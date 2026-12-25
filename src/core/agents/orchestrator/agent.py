import logging
from typing import Any

from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph

from src.core.agents.labeler.schema import FragmentLabel
from src.core.agents.orchestrator.schema import (
    ActionType,
    OrchestratorInput,
    OrchestratorOutputState,
    OrchestratorState,
    TaskSpec,
)

logger = logging.getLogger(__name__)

DEFAULT_TOOLS: dict[str, list[str]] = {
    ActionType.USE_CACHE.value: ["cache_tool"],
    ActionType.ONTOLOGY_LOOKUP.value: ["ontology_tool"],
    ActionType.MEMORY_WRITE.value: ["memory_tool"],
    ActionType.ASK_CLARIFICATION.value: [],
    ActionType.SQL_QUERY.value: ["sql_tool"],
    ActionType.RAG_SEARCH.value: ["sql_tool"],
    ActionType.PYTHON_MATH.value: ["code_execute_tool"],
    ActionType.WEB_SEARCH.value: ["web_search_tool"],
}


def _default_context(action: str, depends_on: list[str], label: str = "") -> dict[str, Any]:
    return {
        "include_history": label == FragmentLabel.FOLLOW_UP.value,
        "max_history_turns": 4 if label == FragmentLabel.FOLLOW_UP.value else 0,
        "include_active_context": action not in (ActionType.USE_CACHE.value, ActionType.PYTHON_MATH.value),
        "include_cache_hits": action == ActionType.USE_CACHE.value,
        "upstream_ids": list(depends_on),
    }


def _normalize_task(raw: dict[str, Any], index: int) -> dict[str, Any]:
    action_raw = raw.get("action", ActionType.SQL_QUERY.value)
    action = action_raw.value if isinstance(action_raw, ActionType) else str(action_raw)
    if action not in DEFAULT_TOOLS:
        action = ActionType.SQL_QUERY.value

    frag_id = str(raw.get("fragment_id") or f"f{index + 1}")
    task_id = str(raw.get("task_id") or frag_id)
    tools = [str(t) for t in (raw.get("tools") or [])] or list(DEFAULT_TOOLS.get(action, []))
    mode = str(raw.get("mode") or "parallel").lower()
    if mode not in ("parallel", "sync"):
        mode = "parallel"
    depends_on = [str(d) for d in (raw.get("depends_on") or []) if d]

    raw_ctx = raw.get("context")
    if isinstance(raw_ctx, dict):
        upstream_ids = [str(u) for u in (raw_ctx.get("upstream_ids") or []) if u]
        for dep in depends_on:
            if dep not in upstream_ids:
                upstream_ids.append(dep)
        context = {
            "include_history": bool(raw_ctx.get("include_history", False)),
            "max_history_turns": max(0, min(10, int(raw_ctx.get("max_history_turns", 0) or 0))),
            "include_active_context": bool(raw_ctx.get("include_active_context", True)),
            "include_cache_hits": bool(raw_ctx.get("include_cache_hits", action == ActionType.USE_CACHE.value)),
            "upstream_ids": upstream_ids,
        }
    else:
        context = _default_context(action, depends_on)

    spec = TaskSpec(
        task_id=task_id,
        fragment_id=frag_id,
        query=str(raw.get("query") or ""),
        action=ActionType(action),
        tools=tools,
        mode=mode,
        priority=max(1, int(raw.get("priority", 1) or 1)),
        depends_on=depends_on,
        context=context,
        instructions=str(raw.get("instructions") or ""),
        rationale=str(raw.get("rationale") or ""),
        scrape=bool(raw.get("scrape", action == ActionType.WEB_SEARCH.value)),
    )
    return spec.model_dump(mode="json")


def _fallback_tasks_from_fragments(state: OrchestratorState) -> list[dict[str, Any]]:
    fragments = state.get("fragments") or []
    plans_by_id = {
        str(p.get("fragment_id")): p
        for p in (state.get("fragment_plans") or [])
        if isinstance(p, dict)
    }
    tasks: list[dict[str, Any]] = []
    for idx, frag in enumerate(fragments):
        fid = str(frag.get("fragment_id") or f"f{idx + 1}")
        label = str(frag.get("label") or FragmentLabel.FRESH.value)
        plan = plans_by_id.get(fid) or {}
        if label == FragmentLabel.REMEMBER.value:
            action = ActionType.MEMORY_WRITE.value
        elif label == FragmentLabel.UNCLEAR.value:
            action = ActionType.ASK_CLARIFICATION.value
        elif plan.get("use_cache"):
            action = ActionType.USE_CACHE.value
        else:
            action = ActionType.SQL_QUERY.value

        deps = [str(d) for d in (frag.get("depends_on") or []) if d]
        tasks.append(
            _normalize_task(
                {
                    "task_id": fid,
                    "fragment_id": fid,
                    "query": str(frag.get("query") or state.get("query") or ""),
                    "action": action,
                    "tools": list(DEFAULT_TOOLS.get(action, [])),
                    "mode": "parallel",
                    "priority": int(frag.get("priority", 1) or 1),
                    "depends_on": deps,
                    "context": _default_context(action, deps, label=label),
                    "rationale": str(plan.get("reason") or ""),
                },
                idx,
            )
        )
    return tasks


def _enforce_capability_invariants(
    tasks: list[dict[str, Any]],
    *,
    requires_live_web: bool,
    requires_computation: bool,
    state: OrchestratorState,
) -> list[dict[str, Any]]:
    updated = list(tasks)
    base_query = str(state.get("query") or "").strip()

    if requires_live_web and not any(t["action"] == ActionType.WEB_SEARCH.value for t in updated):
        ctx = state.get("active_context") or {}
        company_names = [
            str(c.get("name") or "").strip()
            for c in (ctx.get("companies") or [])
            if isinstance(c, dict) and c.get("name")
        ]
        search_q = (
            f"{' '.join(company_names)} {base_query}".strip()
            if company_names and all(n.lower() not in base_query.lower() for n in company_names)
            else base_query
        )
        updated.append(
            _normalize_task(
                {
                    "task_id": "web_live",
                    "fragment_id": "web_live",
                    "query": search_q,
                    "action": ActionType.WEB_SEARCH.value,
                    "tools": ["web_search_tool"],
                    "mode": "parallel",
                    "priority": 1,
                    "depends_on": [],
                    "context": _default_context(ActionType.WEB_SEARCH.value, []),
                    "instructions": "Search live web sources and scrape top results for up-to-date information.",
                    "rationale": "Plan flagged requires_live_web=true without a web_search task.",
                    "scrape": True,
                },
                len(updated),
            )
        )

    if requires_computation and not any(t["action"] == ActionType.PYTHON_MATH.value for t in updated):
        upstream_ids = [
            str(t.get("task_id") or t["fragment_id"])
            for t in updated
            if (t.get("task_id") or t.get("fragment_id"))
            and t.get("action") in (
                ActionType.SQL_QUERY.value,
                ActionType.RAG_SEARCH.value,
                ActionType.WEB_SEARCH.value,
                ActionType.USE_CACHE.value,
            )
        ]
        updated.append(
            _normalize_task(
                {
                    "task_id": "py_compute",
                    "fragment_id": "py_compute",
                    "query": base_query,
                    "action": ActionType.PYTHON_MATH.value,
                    "tools": ["code_execute_tool"],
                    "mode": "parallel",
                    "priority": 2 if upstream_ids else 1,
                    "depends_on": upstream_ids,
                    "context": _default_context(ActionType.PYTHON_MATH.value, upstream_ids),
                    "instructions": "Run Python in the sandbox using /tmp/upstream.json to compute exact derived values.",
                    "rationale": "Plan flagged requires_computation=true without a python_math task.",
                    "scrape": False,
                },
                len(updated),
            )
        )

    return updated


def schedule_waves(tasks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not tasks:
        return []

    known_ids = {t["fragment_id"] for t in tasks} | {t["task_id"] for t in tasks}
    pending = sorted(tasks, key=lambda t: (t.get("priority", 1), t.get("task_id", "")))
    completed: set[str] = set()
    waves: list[dict[str, Any]] = []
    wave_num = 1

    while pending:
        ready = [
            t for t in pending
            if all(dep not in known_ids or dep in completed for dep in (t.get("depends_on") or []))
        ]
        if not ready:
            logger.warning(
                "Dependency cycle or unresolved dependency detected in tasks: %s; breaking cycle.",
                [t.get("task_id") for t in pending],
            )
            ready = [pending[0]]

        parallel_ready = [t for t in ready if t.get("mode") != "sync"]
        sync_ready = [t for t in ready if t.get("mode") == "sync"]

        if parallel_ready:
            batch = parallel_ready
        else:
            batch = [sync_ready[0]]

        batch_keys = {id(t) for t in batch}
        waves.append({"wave": wave_num, "tasks": batch})
        wave_num += 1

        for t in batch:
            completed.add(t["fragment_id"])
            completed.add(t["task_id"])
        pending = [t for t in pending if id(t) not in batch_keys]

    return waves


def _build_strategy_summary(waves: list[dict[str, Any]]) -> str:
    all_tasks = [t for w in waves for t in (w.get("tasks") or [])]
    parallel_count = sum(1 for t in all_tasks if t.get("mode") != "sync")
    sync_count = sum(1 for t in all_tasks if t.get("mode") == "sync")
    return f"{len(waves)} waves, {len(all_tasks)} tasks (parallel: {parallel_count}, sync: {sync_count})"


async def orchestrator_node(state: OrchestratorState) -> OrchestratorOutputState:
    writer = get_stream_writer()
    writer({"node": "orchestrator", "status": "started"})

    planner_form = state.get("planner_form") if isinstance(state.get("planner_form"), dict) else None
    if planner_form and isinstance(planner_form.get("tasks"), list):
        requires_live_web = bool(planner_form.get("requires_live_web", False))
        requires_computation = bool(planner_form.get("requires_computation", False))
        tasks = [
            _normalize_task(t, idx)
            for idx, t in enumerate(planner_form["tasks"])
            if isinstance(t, dict)
        ]
    elif state.get("fragments"):
        requires_live_web = False
        requires_computation = False
        tasks = _fallback_tasks_from_fragments(state)
    else:
        writer({"node": "orchestrator", "status": "completed", "wave_count": 0})
        return {"execution_waves": [], "strategy_summary": "No fragments to execute."}

    tasks = _enforce_capability_invariants(
        tasks,
        requires_live_web=requires_live_web,
        requires_computation=requires_computation,
        state=state,
    )
    waves = schedule_waves(tasks)
    summary = _build_strategy_summary(waves)

    writer({
        "node": "orchestrator",
        "status": "completed",
        "wave_count": len(waves),
        "requires_computation": requires_computation,
        "requires_live_web": requires_live_web,
        "strategy_summary": summary,
    })
    return {
        "execution_waves": waves,
        "strategy_summary": summary,
    }


def build_orchestrator_graph() -> CompiledStateGraph:
    graph = StateGraph(
        OrchestratorState,
        input_schema=OrchestratorInput,
        output_schema=OrchestratorOutputState,
    )
    graph.add_node("orchestrator", orchestrator_node)
    graph.add_edge(START, "orchestrator")
    graph.add_edge("orchestrator", END)
    return graph.compile()


orchestrator_graph = build_orchestrator_graph()


async def orchestrator_node_wrapper(state: OrchestratorInput) -> OrchestratorOutputState:
    return await orchestrator_graph.ainvoke(state)
