import asyncio
import unittest
import uuid
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.outputs import ChatGeneration, LLMResult
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from src import crud
from src.api.routers.traces import router as traces_router
from src.db.session import Base, get_db
from src.lib.usage import TurnUsageCallbackHandler, _truncate_payload
from src.model.enums import MessageRole, ToolCallStatus
from src.model.message import Message
from src.model.session import Session as ChatSession
from src.model.tool_call import ToolCall
from src.model.trace_span import TraceSpan
from src.model.user import User


class TestTurnUsageSpans(unittest.TestCase):
    def test_truncate_payload(self) -> None:
        small = _truncate_payload({"a": 1})
        self.assertEqual(small, {"a": 1})
        big = _truncate_payload({"text": "x" * 500}, max_chars=100)
        self.assertTrue(big["_truncated"])
        self.assertEqual(len(big["preview"]), 100)

    def test_nested_chain_llm_tool_spans(self) -> None:
        cb = TurnUsageCallbackHandler(trace_id="trace-123")
        chain_id = uuid.uuid4()
        llm_id = uuid.uuid4()
        tool_id = uuid.uuid4()

        async def _run() -> None:
            await cb.on_chain_start(
                {"name": "planner"},
                {"query": "AAPL revenue"},
                run_id=chain_id,
                metadata={"langgraph_node": "planner"},
            )
            await cb.on_chat_model_start(
                {"name": "ChatGoogleGenerativeAI"},
                [[HumanMessage(content="plan this")]],
                run_id=llm_id,
                parent_run_id=chain_id,
                invocation_params={"model": "gemini-2.5-flash"},
            )
            ai_msg = AIMessage(
                content='{"ok": true}',
                usage_metadata={
                    "input_tokens": 100,
                    "output_tokens": 50,
                    "total_tokens": 150,
                    "output_token_details": {"reasoning": 10},
                },
                response_metadata={"model_name": "gemini-2.5-flash"},
            )
            await cb.on_llm_end(
                LLMResult(generations=[[ChatGeneration(message=ai_msg)]]),
                run_id=llm_id,
            )
            await cb.on_tool_start(
                {"name": "sql_tool"},
                "SELECT 1",
                run_id=tool_id,
                parent_run_id=chain_id,
            )
            await cb.on_tool_end({"rows": [1]}, run_id=tool_id)
            await cb.on_chain_end({"ok": True}, run_id=chain_id)

        asyncio.run(_run())
        spans = cb.spans()
        self.assertEqual(len(spans), 3)
        by_type = {s["span_type"]: s for s in spans}
        self.assertIn("node", by_type)
        self.assertIn("llm", by_type)
        self.assertIn("tool", by_type)
        self.assertEqual(by_type["llm"]["parent_span_id"], by_type["node"]["id"])
        self.assertEqual(by_type["tool"]["parent_span_id"], by_type["node"]["id"])
        self.assertEqual(by_type["llm"]["total_tokens"], 150)
        self.assertEqual(by_type["llm"]["thinking_tokens"], 10)
        self.assertGreater(by_type["llm"]["estimated_cost_usd"], 0.0)

    def test_executor_emits_tool_span_for_registry_handler(self) -> None:
        from unittest.mock import patch

        from src.core.agents.executor.agent import _make_run_task_node

        async def _fake_sql(task, upstream, ctx):
            return {"output": {"rows": [{"rev": 100}]}, "summary": "Fetched 1 row."}

        cb = TurnUsageCallbackHandler(trace_id="trace-exec")
        node = _make_run_task_node({"sql_tool": _fake_sql})
        state = {
            "task": {
                "fragment_id": "f1",
                "action": "sql_query",
                "tools": ["sql_tool"],
                "query": "Apple revenue",
            },
            "wave": 1,
            "index": 0,
            "fragment": {"fragment_id": "f1", "query": "Apple revenue"},
            "upstream_results": [],
            "query": "Apple revenue",
            "history": [],
            "active_context": {},
        }
        config = {"callbacks": [cb], "run_id": uuid.uuid4()}

        with patch("src.core.agents.executor.agent.get_stream_writer", return_value=lambda _x: None):
            out = asyncio.run(node(state, config))

        self.assertEqual(out["raw_results"][0]["status"], "success")
        tool_spans = [s for s in cb.spans() if s["span_type"] == "tool"]
        self.assertEqual(len(tool_spans), 1)
        self.assertEqual(tool_spans[0]["name"], "sql_tool")
        self.assertEqual(tool_spans[0]["status"], "ok")
        self.assertEqual(tool_spans[0]["outputs"]["summary"], "Fetched 1 row.")

    def test_get_callbacks_reads_parent_run_id_from_callback_manager(self) -> None:
        from src.core.agents.executor.agent import _get_callbacks

        cb = TurnUsageCallbackHandler(trace_id="trace-mgr")
        expected_parent = uuid.uuid4()
        fake_mgr = SimpleNamespace(handlers=[cb], parent_run_id=expected_parent)
        handlers, parent_id = _get_callbacks({"callbacks": fake_mgr})
        self.assertEqual(handlers, [cb])
        self.assertEqual(parent_id, expected_parent)


class TestTracesRouterAndCrud(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(
            self.engine,
            tables=[
                User.__table__,
                ChatSession.__table__,
                Message.__table__,
                ToolCall.__table__,
                TraceSpan.__table__,
            ],
        )
        # Events table needed by get_message_trace
        from src.model.events import Event

        Event.__table__.create(self.engine, checkfirst=True)
        self.SessionLocal = sessionmaker(bind=self.engine)

        app = FastAPI()
        app.include_router(traces_router, prefix="/api/v1")

        def _override_db():
            db = self.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = _override_db
        self.client = TestClient(app)

        with self.SessionLocal() as db:
            user = User(email="ops@example.com", hashed_password="x", name="Ops")
            db.add(user)
            db.flush()
            sess = ChatSession(user_id=user.id, title="Apple Q4")
            db.add(sess)
            db.flush()
            self.session_id = sess.id

            # Message 1: detailed trace_spans
            m1 = Message(session_id=sess.id, role=MessageRole.assistant, content="Revenue was $100B.")
            db.add(m1)
            db.flush()
            self.msg_detailed = m1.id
            root_id = uuid.uuid4()
            crud.bulk_create_trace_spans(
                db,
                [
                    {
                        "id": root_id,
                        "trace_id": "tr-1",
                        "parent_span_id": None,
                        "session_id": sess.id,
                        "message_id": m1.id,
                        "name": "planner",
                        "span_type": "node",
                        "status": "ok",
                        "latency_ms": 1200,
                        "meta": {"langsmith_url": "https://smith.langchain.com/r/123"},
                        "seq": 1,
                    },
                    {
                        "id": uuid.uuid4(),
                        "trace_id": "tr-1",
                        "parent_span_id": root_id,
                        "session_id": sess.id,
                        "message_id": m1.id,
                        "name": "gemini-2.5-flash",
                        "span_type": "llm",
                        "status": "ok",
                        "model_name": "gemini-2.5-flash",
                        "latency_ms": 900,
                        "input_tokens": 200,
                        "output_tokens": 80,
                        "thinking_tokens": 20,
                        "total_tokens": 280,
                        "estimated_cost_usd": 0.00026,
                        "seq": 2,
                    },
                    {
                        "id": uuid.uuid4(),
                        "trace_id": "tr-1",
                        "parent_span_id": None,
                        "session_id": sess.id,
                        "message_id": m1.id,
                        "name": "graph_state",
                        "span_type": "state",
                        "status": "ok",
                        "outputs": {"query": "Apple Q4", "answer": "Revenue was $100B."},
                        "seq": 3,
                    },
                ],
            )

            # Message 2: legacy fallback (no trace_spans)
            m2 = Message(
                session_id=sess.id,
                role=MessageRole.assistant,
                content="Legacy answer",
                chart_payload={
                    "usage": {
                        "input_tokens": 50,
                        "output_tokens": 25,
                        "total_tokens": 75,
                        "estimated_cost_usd": 0.00008,
                        "by_model": {
                            "gemini-2.5-flash": {
                                "input_tokens": 50,
                                "output_tokens": 25,
                                "total_tokens": 75,
                                "calls": 1,
                                "estimated_cost_usd": 0.00008,
                            }
                        },
                    }
                },
            )
            db.add(m2)
            db.flush()
            self.msg_legacy = m2.id
            db.add(
                ToolCall(
                    message_id=m2.id,
                    tool_name="sql_tool",
                    status=ToolCallStatus.success,
                    latency_ms=140,
                    arguments={"recipe": "filing_facts"},
                )
            )
            db.commit()

    def test_session_summaries_and_message_detail(self) -> None:
        r = self.client.get(f"/api/v1/sessions/{self.session_id}/traces")
        self.assertEqual(r.status_code, 200)
        data = {item["message_id"]: item for item in r.json()}
        self.assertTrue(data[str(self.msg_detailed)]["has_detailed_spans"])
        self.assertEqual(data[str(self.msg_detailed)]["total_tokens"], 280)
        self.assertFalse(data[str(self.msg_legacy)]["has_detailed_spans"])
        self.assertEqual(data[str(self.msg_legacy)]["tool_calls"], 1)

        d1 = self.client.get(f"/api/v1/messages/{self.msg_detailed}/trace")
        self.assertEqual(d1.status_code, 200)
        body1 = d1.json()
        self.assertEqual(body1["langsmith_url"], "https://smith.langchain.com/r/123")
        self.assertEqual(body1["summary"]["span_count"], 2)  # excludes state span
        self.assertEqual(body1["graph_state"]["answer"], "Revenue was $100B.")
        self.assertEqual(len(body1["spans"]), 3)

        d2 = self.client.get(f"/api/v1/messages/{self.msg_legacy}/trace")
        self.assertEqual(d2.status_code, 200)
        body2 = d2.json()
        self.assertFalse(body2["summary"]["has_detailed_spans"])
        self.assertEqual(len(body2["spans"]), 2)  # 1 synthesized llm + 1 synthesized tool


if __name__ == "__main__":
    unittest.main()
