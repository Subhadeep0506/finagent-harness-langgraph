import asyncio
import json
import logging
import uuid
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from langgraph.graph.state import CompiledStateGraph
from langgraph.types import Command

from src import crud
from src.api.schemas.chat import ChatRequest, ChatResumeRequest, ChatStateResponse, ContextTag
from src.db.session import SessionLocal
from src.lib.storage.cache import VolatilityClass, get_semantic_cache
from src.lib.usage import TokenUsageSummary, TurnUsageCallbackHandler, merge_usage
from src.model.enums import ApprovalStatus, EventType, MessageRole

logger = logging.getLogger(__name__)
_PENDING_USAGE: dict[str, TokenUsageSummary] = {}
_PENDING_TRACE_ID: dict[str, str] = {}
_PENDING_SPANS: dict[str, list[dict[str, Any]]] = {}

router = APIRouter(prefix="/chat", tags=["Chat"])


def _get_graph(request: Request) -> CompiledStateGraph:
    graph = getattr(request.app.state, "harness_graph", None)
    if graph is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Harness graph is not initialized.",
        )
    return graph


def _format_sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


def _parse_session_uuid(thread_id: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(thread_id)
    except (ValueError, TypeError):
        return None


def _format_tags_for_agent(tags: list[ContextTag]) -> tuple[str, dict[str, Any]]:
    companies = [t for t in tags if t.kind == "company"]
    periods = [t for t in tags if t.kind == "period"]
    filings = [t for t in tags if t.kind == "filing"]

    parts: list[str] = []
    ctx: dict[str, Any] = {}

    if companies:
        names = ", ".join(c.label.strip().rstrip(".") for c in companies if c.label.strip())
        if names:
            parts.append(f"COMPANY: {names}.")
        ciks = [c.cik for c in companies if c.cik]
        if ciks:
            ctx["ciks"] = ciks
        ctx["companies"] = [{"name": c.label, "cik": c.cik} for c in companies]

    if periods:
        period_labels: list[str] = []
        fys: list[int] = []
        fps: list[str] = []
        for p in periods:
            if p.fy is not None and p.fp:
                period_labels.append(f"{p.fy} {p.fp.upper()}")
                fys.append(p.fy)
                fps.append(p.fp.upper())
            elif p.fy is not None:
                period_labels.append(str(p.fy))
                fys.append(p.fy)
            elif p.label.strip():
                period_labels.append(p.label.strip())
        if period_labels:
            parts.append(f"FILING YEAR: {', '.join(period_labels)}.")
        if fys:
            ctx["fy"] = fys[0] if len(fys) == 1 else fys
        if fps:
            ctx["fp"] = fps[0] if len(fps) == 1 else fps

    if filings:
        forms = [f.form or f.label.strip() for f in filings if (f.form or f.label.strip())]
        if forms:
            parts.append(f"FILING: {', '.join(forms)}.")
            ctx["form"] = forms[0] if len(forms) == 1 else forms

    return " ".join(parts), ctx


def _build_input(body: ChatRequest) -> dict[str, Any]:
    prefix, tag_ctx = _format_tags_for_agent(body.tags)
    agent_query = f"{prefix}\n\n{body.query.strip()}" if prefix else body.query.strip()

    merged_ctx = dict(body.active_context or {})
    merged_ctx.update(tag_ctx)
    if body.force_refresh:
        merged_ctx["force_refresh"] = True
    else:
        merged_ctx.pop("force_refresh", None)

    payload: dict[str, Any] = {
        "query": agent_query,
        "active_context": merged_ctx,
    }
    if body.require_plan_approval is not None:
        payload["require_plan_approval"] = body.require_plan_approval
    if body.require_execution_approval is not None:
        payload["require_execution_approval"] = body.require_execution_approval
    if body.user_id is not None:
        payload["user_id"] = body.user_id
    if body.scope_id is not None:
        payload["scope_id"] = body.scope_id
    return payload


def _persist_user_turn(thread_id: str, display_query: str, body: ChatRequest) -> str | None:
    session_uuid = _parse_session_uuid(thread_id)
    if session_uuid is None:
        return None
    try:
        with SessionLocal() as db:
            session = crud.get_session(db, session_uuid)
            if session is None:
                return None
            if session.title == "New research":
                crud.update_session(db, session, title=display_query.strip()[:60] or "New research")
            if body.tags:
                for tag in body.tags:
                    if tag.kind == "company" and tag.cik:
                        crud.pin_entity(db, session, {"cik": tag.cik, "name": tag.label})
            msg = crud.create_message(
                db,
                session_id=session_uuid,
                role=MessageRole.user,
                content=display_query,
            )
            return str(msg.id)
    except Exception:
        logger.exception("Failed to persist user message for thread %s", thread_id)
        return None


def _persist_progress_event(thread_id: str, data: dict[str, Any]) -> None:
    session_uuid = _parse_session_uuid(thread_id)
    if session_uuid is None:
        return
    status_val = str(data.get("status") or "").lower()
    if status_val == "started":
        event_type = EventType.node_start
    elif status_val == "interrupted":
        event_type = EventType.approval_requested
    elif status_val == "resumed":
        event_type = EventType.approval_received
    elif status_val == "error":
        event_type = EventType.error
    else:
        event_type = EventType.node_complete
    try:
        with SessionLocal() as db:
            if crud.get_session(db, session_uuid) is None:
                return
            crud.create_event(db, session_id=session_uuid, event_type=event_type, payload=data)
    except Exception:
        logger.debug("Skipping event persistence for thread %s", thread_id, exc_info=True)


def _persist_interrupt(thread_id: str, payload: dict[str, Any]) -> None:
    session_uuid = _parse_session_uuid(thread_id)
    if session_uuid is None:
        return
    try:
        with SessionLocal() as db:
            if crud.get_session(db, session_uuid) is None:
                return
            prompt = str(payload.get("reason") or payload.get("stage") or "Approval required")
            crud.create_approval(db, session_id=session_uuid, prompt=prompt, payload=payload)
    except Exception:
        logger.debug("Skipping approval creation for thread %s", thread_id, exc_info=True)


def _persist_resume_approval(thread_id: str, response: Any) -> None:
    session_uuid = _parse_session_uuid(thread_id)
    if session_uuid is None:
        return
    try:
        with SessionLocal() as db:
            pending = crud.get_pending_approval(db, session_uuid)
            if pending is None:
                return
            approved = True
            if isinstance(response, dict) and "approved" in response:
                approved = bool(response["approved"])
            elif isinstance(response, str) and response.strip().lower() in {"reject", "rejected", "no", "cancel", "abort", "deny"}:
                approved = False
            crud.resolve_approval(
                db,
                pending,
                status=ApprovalStatus.approved if approved else ApprovalStatus.rejected,
                response=json.dumps(response, default=str),
            )
    except Exception:
        logger.debug("Skipping approval resolution for thread %s", thread_id, exc_info=True)


def _persist_assistant_turn(thread_id: str, resp: ChatStateResponse) -> str | None:
    session_uuid = _parse_session_uuid(thread_id)
    if session_uuid is None:
        return None
    try:
        with SessionLocal() as db:
            if crud.get_session(db, session_uuid) is None:
                return None
            chart_meta = dict(resp.chart_payload) if isinstance(resp.chart_payload, dict) else {}
            if resp.follow_up_suggestions:
                chart_meta["follow_up_suggestions"] = resp.follow_up_suggestions
            if resp.execution_results:
                chart_meta["execution_results"] = resp.execution_results
            if resp.usage:
                chart_meta["usage"] = resp.usage
            token_count = (
                int(resp.usage["total_tokens"])
                if isinstance(resp.usage, dict) and resp.usage.get("total_tokens")
                else None
            )
            msg = crud.create_message(
                db,
                session_id=session_uuid,
                role=MessageRole.assistant,
                content=resp.answer,
                citations=resp.citations or None,
                chart_payload=chart_meta or None,
                token_count=token_count,
            )
            for idx, res in enumerate(resp.execution_results or []):
                if not isinstance(res, dict):
                    continue
                tc = crud.create_tool_call(
                    db,
                    message_id=msg.id,
                    tool_name=str(res.get("action") or res.get("tool") or "tool"),
                    arguments={"query": res.get("query")},
                    call_id=f"{res.get('fragment_id') or idx}",
                    fragment_id=res.get("fragment_id"),
                )
                if str(res.get("status") or "").lower() == "error":
                    crud.fail_tool_call(db, tc, error=str(res.get("error") or res.get("summary") or "error"))
                else:
                    crud.complete_tool_call(db, tc, result=res)
            return str(msg.id)
    except Exception:
        logger.exception("Failed to persist assistant message for thread %s", thread_id)
        return None


def _snapshot_to_response(thread_id: str, snapshot: Any) -> ChatStateResponse:
    if snapshot is None or not getattr(snapshot, "values", None):
        return ChatStateResponse(thread_id=thread_id, status="not_found")

    values = snapshot.values or {}
    pending_interrupt: dict[str, Any] | None = None
    for task in getattr(snapshot, "tasks", None) or ():
        interrupts = getattr(task, "interrupts", None) or ()
        if interrupts:
            pending_interrupt = interrupts[0].value
            break

    if pending_interrupt is not None:
        state_status = "interrupted"
    elif values.get("aborted"):
        state_status = "aborted"
    else:
        state_status = "completed"

    return ChatStateResponse(
        thread_id=thread_id,
        status=state_status,
        interrupt=pending_interrupt,
        answer=str(values.get("answer") or ""),
        citations=list(values.get("citations") or []),
        chart_payload=values.get("chart_payload"),
        follow_up_suggestions=list(values.get("follow_up_suggestions") or []),
        active_context=dict(values.get("active_context") or {}),
        execution_results=list(values.get("execution_results") or []),
        history=list(values.get("history") or []),
    )


def _persist_trace_spans(
    thread_id: str,
    message_id: str | None,
    spans: list[dict[str, Any]],
) -> None:
    session_uuid = _parse_session_uuid(thread_id)
    if session_uuid is None or not spans:
        return
    msg_uuid = _parse_session_uuid(message_id) if message_id else None
    try:
        with SessionLocal() as db:
            if crud.get_session(db, session_uuid) is None:
                return
            rows = [
                {
                    **span,
                    "session_id": session_uuid,
                    "message_id": msg_uuid,
                }
                for span in spans
            ]
            crud.bulk_create_trace_spans(db, rows)
    except Exception:
        logger.debug("Skipping trace_spans persistence for thread %s", thread_id, exc_info=True)


async def _stream_graph_run(
    graph: CompiledStateGraph,
    graph_input: Any,
    thread_id: str,
) -> AsyncIterator[str]:
    trace_id = _PENDING_TRACE_ID.pop(thread_id, None) or str(uuid.uuid4())
    prior_spans = _PENDING_SPANS.pop(thread_id, [])
    usage_cb = TurnUsageCallbackHandler(trace_id=trace_id)
    config = {"configurable": {"thread_id": thread_id}, "callbacks": [usage_cb]}
    yield _format_sse("start", {"thread_id": thread_id, "trace_id": trace_id})
    try:
        async for chunk in graph.astream(
            graph_input,
            config=config,
            stream_mode=["custom", "updates"],
            subgraphs=True,
        ):
            if len(chunk) == 3:
                _namespace, mode, data = chunk
            else:
                mode, data = chunk

            if mode == "custom":
                payload = data if isinstance(data, dict) else {"data": data}
                await asyncio.to_thread(_persist_progress_event, thread_id, payload)
                yield _format_sse("progress", payload)
            elif mode == "updates" and isinstance(data, dict) and "__interrupt__" in data:
                interrupts = data["__interrupt__"]
                if interrupts:
                    payload = interrupts[0].value if hasattr(interrupts[0], "value") else interrupts[0]
                    usage_cb.record_custom_span(
                        name=f"interrupt:{payload.get('stage', 'hitl') if isinstance(payload, dict) else 'hitl'}",
                        span_type="gate",
                        status="interrupted",
                        outputs=payload if isinstance(payload, dict) else {"value": payload},
                    )
                    if isinstance(payload, dict):
                        await asyncio.to_thread(_persist_interrupt, thread_id, payload)
                    yield _format_sse("interrupt", {"thread_id": thread_id, "interrupt": payload})

        snapshot = await graph.aget_state(config)
        final_resp = _snapshot_to_response(thread_id, snapshot)
        raw_values = getattr(snapshot, "values", None)
        state_snapshot = dict(raw_values) if isinstance(raw_values, dict) else None
        combined_usage = merge_usage(_PENDING_USAGE.pop(thread_id, None), usage_cb.summary())
        if final_resp.status == "interrupted":
            if state_snapshot is not None:
                stage = (
                    final_resp.interrupt.get("stage", "hitl")
                    if isinstance(final_resp.interrupt, dict)
                    else "hitl"
                )
                usage_cb.record_custom_span(
                    name=f"graph_state:interrupt:{stage}",
                    span_type="state",
                    status="interrupted",
                    outputs=state_snapshot,
                    max_payload_chars=64_000,
                )
            _PENDING_USAGE[thread_id] = combined_usage
            _PENDING_TRACE_ID[thread_id] = trace_id
            _PENDING_SPANS[thread_id] = [*prior_spans, *usage_cb.spans()]
        else:
            if state_snapshot is not None:
                usage_cb.record_custom_span(
                    name="graph_state",
                    span_type="state",
                    status="error" if final_resp.status == "aborted" else "ok",
                    outputs=state_snapshot,
                    max_payload_chars=64_000,
                )
            combined_spans = [*prior_spans, *usage_cb.spans()]
            if combined_usage.total_tokens > 0:
                final_resp.usage = combined_usage.model_dump(mode="json")
            msg_id = await asyncio.to_thread(_persist_assistant_turn, thread_id, final_resp)
            final_resp.message_id = msg_id
            await asyncio.to_thread(_persist_trace_spans, thread_id, msg_id, combined_spans)
            yield _format_sse("complete", final_resp.model_dump(mode="json"))
    except Exception as exc:
        logger.exception("Harness stream failed for thread %s", thread_id)
        yield _format_sse("error", {"thread_id": thread_id, "detail": str(exc)})


@router.post("/stream")
async def stream_chat(body: ChatRequest, request: Request) -> StreamingResponse:
    graph = _get_graph(request)
    display_query = body.display_query or body.query
    await asyncio.to_thread(_persist_user_turn, body.thread_id, display_query, body)
    return StreamingResponse(
        _stream_graph_run(graph, _build_input(body), body.thread_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/resume")
async def resume_chat(body: ChatResumeRequest, request: Request) -> StreamingResponse:
    graph = _get_graph(request)
    await asyncio.to_thread(_persist_resume_approval, body.thread_id, body.response)
    return StreamingResponse(
        _stream_graph_run(graph, Command(resume=body.response), body.thread_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/invoke", response_model=ChatStateResponse)
async def invoke_chat(body: ChatRequest, request: Request) -> ChatStateResponse:
    graph = _get_graph(request)
    usage_cb = TurnUsageCallbackHandler()
    config = {"configurable": {"thread_id": body.thread_id}, "callbacks": [usage_cb]}
    await graph.ainvoke(_build_input(body), config=config)
    snapshot = await graph.aget_state(config)
    resp = _snapshot_to_response(body.thread_id, snapshot)
    summary = usage_cb.summary()
    if summary.total_tokens > 0:
        resp.usage = summary.model_dump(mode="json")
    return resp


@router.get("/threads/{thread_id}", response_model=ChatStateResponse)
async def get_thread_state(thread_id: str, request: Request) -> ChatStateResponse:
    graph = _get_graph(request)
    config = {"configurable": {"thread_id": thread_id}}
    snapshot = await graph.aget_state(config)
    return _snapshot_to_response(thread_id, snapshot)


@router.delete("/cache")
async def purge_cache(
    scope_id: str = "finqa_cache",
    volatility_class: VolatilityClass | None = None,
    cik: str | None = None,
) -> dict[str, Any]:
    deleted = await get_semantic_cache().clear(
        scope_id=scope_id,
        volatility_class=volatility_class,
        cik=cik,
    )
    return {"deleted": deleted, "scope_id": scope_id}
