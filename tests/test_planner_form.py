import asyncio
import unittest
from unittest.mock import patch

from src.core.agents.executor.agent import dispatch_wave
from src.core.agents.orchestrator.agent import orchestrator_node, schedule_waves
from src.core.agents.orchestrator.schema import ActionType
from src.core.agents.planner.agent import build_plan_summary, derive_fragment_plans
from src.core.agents.planner.schema import ContextSpec, ExecutionMode, PlannedTask, PlannerForm
from src.core.harness.graph import after_planner_gate_node, route_after_curator, route_after_executor


class TestPlannerFormHelpers(unittest.TestCase):
    def test_derive_fragment_plans_and_summary(self) -> None:
        form = PlannerForm(
            requires_computation=True,
            tasks=[
                PlannedTask(
                    task_id="f1",
                    fragment_id="f1",
                    query="AAPL revenue",
                    action=ActionType.SQL_QUERY,
                    tools=["sql_tool"],
                    mode=ExecutionMode.PARALLEL,
                    rationale="Fetch reported revenue.",
                ),
                PlannedTask(
                    task_id="f1_math",
                    fragment_id="f1_math",
                    query="YoY growth",
                    action=ActionType.PYTHON_MATH,
                    tools=["code_execute_tool"],
                    mode=ExecutionMode.SYNC,
                    depends_on=["f1"],
                    context=ContextSpec(include_active_context=False, upstream_ids=["f1"]),
                    rationale="Compute exact growth.",
                ),
            ],
            run_curator=True,
            run_cache_write=True,
        )
        plans = derive_fragment_plans(form, [{"fragment_id": "f1", "query": "AAPL revenue"}])
        self.assertEqual(len(plans), 2)
        self.assertFalse(plans[0]["use_cache"])
        summary = build_plan_summary(form)
        self.assertIn("sql_query(f1)", summary)
        self.assertIn("python_math(f1_math)", summary)
        self.assertIn("curator=on, cache_write=on", summary)


class TestDeterministicOrchestrator(unittest.TestCase):
    def test_parallel_and_sync_waves_with_dependencies(self) -> None:
        form = {
            "requires_computation": False,
            "requires_live_web": False,
            "tasks": [
                {"task_id": "f1", "fragment_id": "f1", "query": "q1", "action": "sql_query", "mode": "parallel"},
                {"task_id": "f2", "fragment_id": "f2", "query": "q2", "action": "web_search", "mode": "parallel"},
                {
                    "task_id": "f3",
                    "fragment_id": "f3",
                    "query": "q3",
                    "action": "python_math",
                    "mode": "sync",
                    "depends_on": ["f1", "f2"],
                },
            ],
        }
        with patch("src.core.agents.orchestrator.agent.get_stream_writer", return_value=lambda _x: None):
            out = asyncio.run(orchestrator_node({"planner_form": form, "query": "q"}))
        waves = out["execution_waves"]
        self.assertEqual(len(waves), 2)
        self.assertEqual({t["fragment_id"] for t in waves[0]["tasks"]}, {"f1", "f2"})
        self.assertEqual([t["fragment_id"] for t in waves[1]["tasks"]], ["f3"])
        self.assertEqual(waves[0]["tasks"][0]["tools"], ["sql_tool"])
        self.assertEqual(waves[0]["tasks"][1]["tools"], ["web_search_tool"])
        self.assertEqual(waves[1]["tasks"][0]["context"]["upstream_ids"], ["f1", "f2"])
        self.assertIn("parallel: 2, sync: 1", out["strategy_summary"])

    def test_capability_invariants_inject_missing_tasks(self) -> None:
        form = {
            "requires_computation": True,
            "requires_live_web": True,
            "tasks": [
                {"task_id": "f1", "fragment_id": "f1", "query": "Apple rev", "action": "sql_query", "mode": "parallel"},
            ],
        }
        with patch("src.core.agents.orchestrator.agent.get_stream_writer", return_value=lambda _x: None):
            out = asyncio.run(orchestrator_node({"planner_form": form, "query": "Apple rev growth"}))
        all_actions = {t["action"] for w in out["execution_waves"] for t in w["tasks"]}
        self.assertIn("web_search", all_actions)
        self.assertIn("python_math", all_actions)

    def test_cycle_breaks_cleanly(self) -> None:
        tasks = [
            {"task_id": "a", "fragment_id": "a", "depends_on": ["b"], "mode": "parallel", "priority": 1},
            {"task_id": "b", "fragment_id": "b", "depends_on": ["a"], "mode": "parallel", "priority": 2},
        ]
        waves = schedule_waves(tasks)
        self.assertEqual(len(waves), 2)


class TestExecutorContextScoping(unittest.TestCase):
    def test_dispatch_wave_scopes_context(self) -> None:
        state = {
            "execution_waves": [
                {
                    "wave": 2,
                    "tasks": [
                        {
                            "fragment_id": "f1_math",
                            "action": "python_math",
                            "depends_on": ["f1"],
                            "context": {
                                "include_history": True,
                                "max_history_turns": 2,
                                "include_active_context": False,
                                "include_cache_hits": False,
                                "upstream_ids": ["f1"],
                            },
                        }
                    ],
                }
            ],
            "current_wave_index": 0,
            "fragments": [{"fragment_id": "f1_math", "query": "calc", "cache_hits": [{"score": 0.5}]}],
            "raw_results": [
                {"fragment_id": "f1", "output": {"rev": 100}, "_wave": 1, "_index": 0},
                {"fragment_id": "f2", "output": {"noise": 1}, "_wave": 1, "_index": 1},
            ],
            "history": [{"role": "user", "content": f"m{i}"} for i in range(5)],
            "active_context": {"ciks": [320193]},
            "query": "calc",
        }
        sends = dispatch_wave(state)
        self.assertEqual(len(sends), 1)
        worker_arg = sends[0].arg
        self.assertEqual(len(worker_arg["history"]), 2)
        self.assertEqual(worker_arg["history"][0]["content"], "m3")
        self.assertEqual(worker_arg["active_context"], {})
        self.assertNotIn("cache_hits", worker_arg["fragment"])
        self.assertEqual([u["fragment_id"] for u in worker_arg["upstream_results"]], ["f1"])

    def test_dispatch_wave_resolves_task_id_dependencies(self) -> None:
        state = {
            "execution_waves": [
                {
                    "wave": 2,
                    "tasks": [
                        {
                            "task_id": "f4_math",
                            "fragment_id": "f4",
                            "action": "python_math",
                            "depends_on": ["f2_sql"],
                            "context": {
                                "include_history": False,
                                "max_history_turns": 0,
                                "include_active_context": False,
                                "include_cache_hits": False,
                                "upstream_ids": ["f2_sql"],
                            },
                        }
                    ],
                }
            ],
            "current_wave_index": 0,
            "fragments": [{"fragment_id": "f4", "query": "compute margins"}],
            "raw_results": [
                {"task_id": "f2_sql", "fragment_id": "f2", "action": "sql_query", "output": {"rows": [{"v": 1}]}, "_wave": 1, "_index": 0},
                {"task_id": "f3_web", "fragment_id": "f3", "action": "web_search", "output": {"results": []}, "_wave": 1, "_index": 1},
            ],
            "history": [],
            "active_context": {},
            "query": "compute margins",
        }
        sends = dispatch_wave(state)
        self.assertEqual(len(sends), 1)
        upstream = sends[0].arg["upstream_results"]
        self.assertEqual([u["task_id"] for u in upstream], ["f2_sql"])

    def test_dispatch_wave_preserves_multiple_tasks_for_same_fragment_id(self) -> None:
        state = {
            "execution_waves": [
                {
                    "wave": 2,
                    "tasks": [
                        {
                            "task_id": "f1_math",
                            "fragment_id": "f1_math",
                            "action": "python_math",
                            "depends_on": ["f1"],
                            "context": {
                                "include_history": False,
                                "max_history_turns": 0,
                                "include_active_context": False,
                                "include_cache_hits": False,
                                "upstream_ids": [],
                            },
                        }
                    ],
                }
            ],
            "current_wave_index": 0,
            "fragments": [{"fragment_id": "f1_math", "query": "compare"}],
            "raw_results": [
                {"task_id": "f1_msft", "fragment_id": "f1", "action": "sql_query", "output": {"rows": [{"c": "MSFT"}]}, "_wave": 1, "_index": 0},
                {"task_id": "f1_googl", "fragment_id": "f1", "action": "sql_query", "output": {"rows": [{"c": "GOOGL"}]}, "_wave": 1, "_index": 1},
            ],
            "history": [],
            "active_context": {},
            "query": "compare",
        }
        sends = dispatch_wave(state)
        self.assertEqual([u["task_id"] for u in sends[0].arg["upstream_results"]], ["f1_msft", "f1_googl"])


class TestHarnessGatesAndRouting(unittest.TestCase):
    def test_after_planner_gate_syncs_modes_into_form(self) -> None:
        state = {
            "require_plan_approval": True,
            "fragments": [
                {"fragment_id": "f1", "query": "q1"},
                {"fragment_id": "f2", "query": "q2"},
            ],
            "fragment_plans": [
                {"fragment_id": "f1", "use_cache": True, "reason": "hit"},
                {"fragment_id": "f2", "use_cache": False, "reason": "fresh"},
            ],
            "planner_form": {
                "tasks": [
                    {"task_id": "f1", "fragment_id": "f1", "action": "use_cache", "tools": ["cache_tool"]},
                    {"task_id": "f2", "fragment_id": "f2", "action": "sql_query", "tools": ["sql_tool"]},
                ],
                "run_curator": True,
                "run_cache_write": True,
            },
            "approvals": [],
        }
        resume = {"approved": True, "modes": {"f1": "fresh", "f2": "skip"}}
        with (
            patch("src.core.harness.graph.get_stream_writer", return_value=lambda _x: None),
            patch("src.core.harness.graph.interrupt", return_value=resume) as mock_int,
        ):
            out = after_planner_gate_node(state)
        self.assertIn("planner_form", mock_int.call_args.args[0])
        tasks = out["planner_form"]["tasks"]
        self.assertEqual(len(tasks), 1)
        self.assertEqual(tasks[0]["fragment_id"], "f1")
        self.assertEqual(tasks[0]["action"], "sql_query")

    def test_conditional_routing_respects_form_flags(self) -> None:
        self.assertEqual(route_after_executor({"planner_form": {"run_curator": False}}), "finalize_turn")
        self.assertEqual(route_after_executor({"planner_form": {"run_curator": True}}), "curator")
        self.assertEqual(route_after_curator({"planner_form": {"run_cache_write": False}}), "finalize_turn")
        self.assertEqual(route_after_curator({"planner_form": {"run_cache_write": True}}), "cache_write")


if __name__ == "__main__":
    unittest.main()
