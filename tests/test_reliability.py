import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from langchain_core.exceptions import OutputParserException

from src.api.routers.memory import router as memory_router
from src.core.agents.curator.agent import _enforce_grounding_guard
from src.core.agents.planner.agent import planner_node
from src.core.agents.planner.schema import PlannerForm, PlannerOutput
from src.core.harness.graph import prepare_turn_node
from src.core.tools.code_execute_tool import _curate_sandbox_result, code_execute_tool
from src.core.tools.web_search_tool import _build_effective_query
from src.lib.storage.memory import MemoryStoreManager
from src.lib.temporal import build_temporal_context, format_temporal_header
from src.lib.tickers import ciks_for_ticker_query, search_tickers, ticker_for_cik


class TestTemporalContext(unittest.TestCase):
    def test_build_and_format_temporal_context(self) -> None:
        ctx = build_temporal_context(
            {"current_date": "2026-12-23", "current_year": 2026, "latest_db_filing_date": "2025-11-15"}
        )
        self.assertEqual(ctx["current_date"], "2026-12-23")
        self.assertEqual(ctx["current_year"], 2026)
        self.assertEqual(ctx["latest_db_filing_date"], "2025-11-15")
        header = format_temporal_header(ctx)
        self.assertIn("2026-12-23", header)
        self.assertIn("2025-11-15", header)

    def test_prepare_turn_sets_temporal_fields(self) -> None:
        with (
            patch(
                "src.core.harness.graph.get_latest_db_filing_date",
                new=AsyncMock(return_value="2025-10-31"),
            ),
            patch("src.core.harness.graph.get_stream_writer", return_value=lambda _x: None),
        ):
            out = asyncio.run(prepare_turn_node({"query": "Apple revenue", "active_context": {}, "history": []}))
        self.assertIn("current_date", out)
        self.assertIn("current_year", out)
        self.assertEqual(out["latest_db_filing_date"], "2025-10-31")


class TestPlannerRetryAndCuratorGuard(unittest.TestCase):
    def test_planner_retries_on_output_parser_exception(self) -> None:
        calls: list[dict] = []
        valid_out = PlannerOutput(
            form=PlannerForm(
                requires_computation=False,
                requires_live_web=False,
                tasks=[],
                run_curator=True,
                run_cache_write=False,
            )
        )

        class _FakeRouter:
            def call(self, **kwargs):
                calls.append(kwargs)
                mock_llm = MagicMock()
                mock_struct = AsyncMock()
                if len(calls) == 1:
                    mock_struct.ainvoke.side_effect = OutputParserException("bad json")
                else:
                    mock_struct.ainvoke.return_value = valid_out
                mock_llm.with_structured_output.return_value = mock_struct
                return mock_llm

        with (
            patch("src.core.agents.planner.agent.ModelRouter", _FakeRouter),
            patch("src.core.agents.planner.agent.get_stream_writer", return_value=lambda _x: None),
        ):
            res = asyncio.run(
                planner_node(
                    {
                        "query": "test",
                        "fragments": [{"fragment_id": "f1", "query": "test"}],
                        "current_date": "2026-12-23",
                        "current_year": 2026,
                        "latest_db_filing_date": "2025-10-31",
                    }
                )
            )

        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0]["max_tokens"], 4096)
        self.assertTrue(calls[0]["thinking"])
        self.assertEqual(calls[0]["thinking_complexity"], "low")
        self.assertFalse(calls[1]["thinking"])
        self.assertIn("planner_form", res)
        self.assertIn("curator=on, cache_write=off", res["plan_summary"])

    def test_curator_guard_strips_sec_edgar_on_zero_rows(self) -> None:
        citations = [
            {"id": 1, "source": "sec_edgar", "adsh": "0001"},
            {"id": 2, "source": "web_search", "snippet": "news"},
        ]
        chart = {"title": "Stale chart", "data": [{"period": "FY2023", "rev": 100}]}
        exec_results = [
            {"action": "sql_query", "status": "success", "output": {"row_count": 0, "rows": []}}
        ]
        cleaned_cits, cleaned_chart = _enforce_grounding_guard(citations, chart, exec_results)
        self.assertEqual(len(cleaned_cits), 1)
        self.assertEqual(cleaned_cits[0]["source"], "web_search")
        self.assertIsNone(cleaned_chart)

    def test_curator_guard_preserves_when_sql_has_rows(self) -> None:
        citations = [{"id": 1, "source": "sec_edgar", "adsh": "0001"}]
        chart = {"title": "Valid", "data": [{"period": "FY2023", "rev": 100}]}
        exec_results = [
            {"action": "sql_query", "status": "success", "output": {"row_count": 1, "rows": [{"value": 100}]}}
        ]
        cleaned_cits, cleaned_chart = _enforce_grounding_guard(citations, chart, exec_results)
        self.assertEqual(cleaned_cits, citations)
        self.assertEqual(cleaned_chart, chart)


class TestTickersAndDaytonaMeta(unittest.TestCase):
    def test_ticker_lookup(self) -> None:
        matches = search_tickers("@aapl")
        self.assertTrue(matches)
        self.assertEqual(matches[0]["ticker"], "AAPL")
        self.assertEqual(matches[0]["cik"], "0000320193")
        self.assertEqual(ticker_for_cik(320193), "AAPL")
        self.assertIn(1045810, ciks_for_ticker_query("NVDA"))

    def test_daytona_metadata_included_in_sandbox_result(self) -> None:
        res = _curate_sandbox_result(
            code="print('{}')",
            explanation="ok",
            stdout="{}",
            stderr="",
            error=None,
            exit_code=0,
            timed_out=False,
            latency_ms=420,
            sandbox_id="sbx-12345",
        )
        out = res["output"]
        self.assertEqual(out["sandbox_id"], "sbx-12345")
        self.assertEqual(out["exit_code"], 0)
        self.assertFalse(out["timed_out"])
        self.assertEqual(out["latency_ms"], 420)

    def test_code_execute_tool_fails_fast_on_empty_upstream(self) -> None:
        task = {
            "task_id": "f4_math",
            "fragment_id": "f4",
            "action": "python_math",
            "query": "Compute YoY revenue growth",
            "depends_on": ["f2_sql"],
            "context": {"upstream_ids": ["f2_sql"]},
        }
        with patch("src.core.tools.code_execute_tool.DaytonaEngine") as mock_engine:
            res = asyncio.run(code_execute_tool(task, [], {}))
        mock_engine.assert_not_called()
        self.assertFalse(res["output"]["ok"])
        self.assertEqual(res["output"]["sandbox_id"], "")
        self.assertIn("missing or empty", res["summary"].lower())

    def test_code_execute_tool_fails_fast_on_zero_row_upstream_sql(self) -> None:
        task = {
            "task_id": "f4_math",
            "fragment_id": "f4",
            "action": "python_math",
            "query": "Compute margin delta",
            "depends_on": ["f2_sql"],
            "context": {"upstream_ids": ["f2_sql"]},
        }
        upstream = [
            {
                "task_id": "f2_sql",
                "fragment_id": "f2",
                "action": "sql_query",
                "status": "success",
                "output": {"row_count": 0, "rows": []},
            }
        ]
        with patch("src.core.tools.code_execute_tool.DaytonaEngine") as mock_engine:
            res = asyncio.run(code_execute_tool(task, upstream, {}))
        mock_engine.assert_not_called()
        self.assertFalse(res["output"]["ok"])

    def test_web_search_query_enrichment(self) -> None:
        task = {"query": "Search the web for any major AI capex or restructuring announcements in 2026."}
        ctx = {"companies": [{"name": "MICROSOFT CORP"}, {"name": "Alphabet Inc."}]}
        effective = _build_effective_query(task, ctx)
        self.assertEqual(
            effective,
            "MICROSOFT CORP Alphabet Inc any major AI capex or restructuring announcements in 2026",
        )
        already_scoped = _build_effective_query(
            {"query": "Microsoft 2026 AI capex guidance"},
            {"companies": [{"name": "MICROSOFT CORP"}]},
        )
        self.assertEqual(already_scoped, "Microsoft 2026 AI capex guidance")

    def test_executor_sets_task_id_and_propagates_tool_error(self) -> None:
        from src.core.agents.executor.agent import _execute_task
        from src.core.agents.executor.schema import ExecutionStatus

        async def _failing_tool(_task, _upstream, _ctx):
            return {
                "output": {"ok": False, "error": "No usable upstream data"},
                "summary": "Skipped Python execution.",
                "citations": [],
            }

        state = {
            "task": {
                "task_id": "f4_math",
                "fragment_id": "f4",
                "action": "python_math",
                "tools": ["code_execute_tool"],
                "query": "Compute margins",
            },
            "wave": 2,
            "index": 0,
            "fragment": {"fragment_id": "f4"},
            "upstream_results": [],
            "query": "Compute margins",
            "history": [],
            "active_context": {},
        }
        result = asyncio.run(
            _execute_task(state, {"python_math": _failing_tool}, None, 0.0)
        )
        self.assertEqual(result.task_id, "f4_math")
        self.assertEqual(result.fragment_id, "f4")
        self.assertEqual(result.status, ExecutionStatus.ERROR)
        self.assertIn("No usable upstream data", result.error or "")


class TestMemoryApiRouter(unittest.TestCase):
    def test_notes_and_context_files_crud(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = str(Path(tmpdir) / "memory.sqlite")
            mgr = MemoryStoreManager(db_path=db_path)

            from contextlib import asynccontextmanager

            @asynccontextmanager
            async def lifespan(app: FastAPI):
                await mgr.open()
                app.state.memory_store_manager = mgr
                try:
                    yield
                finally:
                    await mgr.close()

            app = FastAPI(lifespan=lifespan)
            app.include_router(memory_router, prefix="/api/v1")

            with TestClient(app) as client:
                r = client.post("/api/v1/memory/notes", json={"user_id": "u1", "text": "Use diluted EPS"})
                self.assertEqual(r.status_code, 201)
                note_id = r.json()["id"]

                r = client.get("/api/v1/memory/notes?user_id=u1")
                self.assertEqual(r.status_code, 200)
                self.assertEqual(len(r.json()), 1)

                r = client.patch(
                    f"/api/v1/memory/notes/{note_id}",
                    json={"user_id": "u1", "text": "Always use diluted EPS"},
                )
                self.assertEqual(r.status_code, 200)
                self.assertEqual(r.json()["text"], "Always use diluted EPS")

                r = client.post(
                    "/api/v1/memory/context-files",
                    json={"user_id": "u1", "name": "comp_sheet.csv", "size": 2048, "type": "text/csv"},
                )
                self.assertEqual(r.status_code, 201)
                file_id = r.json()["id"]

                r = client.get("/api/v1/memory/context-files?user_id=u1")
                self.assertEqual(r.status_code, 200)
                self.assertEqual(r.json()[0]["name"], "comp_sheet.csv")

                self.assertEqual(
                    client.delete(f"/api/v1/memory/context-files/{file_id}?user_id=u1").status_code,
                    204,
                )
                self.assertEqual(
                    client.delete(f"/api/v1/memory/notes/{note_id}?user_id=u1").status_code,
                    204,
                )
                self.assertEqual(client.get("/api/v1/memory/notes?user_id=u1").json(), [])


if __name__ == "__main__":
    unittest.main()
