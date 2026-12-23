import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session as DBSession

from src import crud
from src.api.schemas.traces import MessageTraceDetail, MessageTraceSummary, TraceSpanOut
from src.db.session import get_db
from src.model.enums import MessageRole

router = APIRouter(tags=["Traces"])


def _extract_usage_from_message(msg: Any) -> dict[str, Any]:
    payload = getattr(msg, "chart_payload", None)
    if isinstance(payload, dict) and isinstance(payload.get("usage"), dict):
        return payload["usage"]
    return {}


def _synthesize_fallback_spans(msg: Any, tool_calls: list[Any]) -> list[TraceSpanOut]:
    spans: list[TraceSpanOut] = []
    usage = _extract_usage_from_message(msg)
    trace_id = f"legacy-{msg.id}"
    by_model = usage.get("by_model") if isinstance(usage.get("by_model"), dict) else {}
    seq = 1
    for model_name, bucket in by_model.items():
        if not isinstance(bucket, dict):
            continue
        spans.append(
            TraceSpanOut(
                id=uuid.uuid4(),
                trace_id=trace_id,
                parent_span_id=None,
                session_id=msg.session_id,
                message_id=msg.id,
                name=f"LLM ({model_name})",
                span_type="llm",
                status="ok",
                model_name=str(model_name),
                started_at=msg.created_at,
                ended_at=msg.created_at,
                latency_ms=0,
                input_tokens=int(bucket.get("input_tokens") or 0),
                output_tokens=int(bucket.get("output_tokens") or 0),
                thinking_tokens=int(bucket.get("thinking_tokens") or 0),
                total_tokens=int(bucket.get("total_tokens") or 0),
                estimated_cost_usd=float(bucket.get("estimated_cost_usd") or 0.0),
                meta={"synthesized": True, "calls": int(bucket.get("calls") or 1)},
                seq=seq,
            )
        )
        seq += 1

    for tc in tool_calls:
        spans.append(
            TraceSpanOut(
                id=tc.id,
                trace_id=trace_id,
                parent_span_id=None,
                session_id=msg.session_id,
                message_id=msg.id,
                name=tc.tool_name,
                span_type="tool",
                status="error" if str(tc.status).endswith("error") else "ok",
                started_at=tc.created_at,
                ended_at=tc.completed_at or tc.created_at,
                latency_ms=int(tc.latency_ms or 0),
                inputs=tc.arguments if isinstance(tc.arguments, dict) else None,
                outputs=tc.result if isinstance(tc.result, dict) else None,
                error=tc.error,
                meta={"synthesized": True, "fragment_id": tc.fragment_id},
                seq=seq,
            )
        )
        seq += 1
    return spans


def _build_legacy_summary(msg: Any, tool_calls: list[Any]) -> MessageTraceSummary:
    usage = _extract_usage_from_message(msg)
    by_model = usage.get("by_model") if isinstance(usage.get("by_model"), dict) else {}
    llm_calls = sum(int(v.get("calls") or 0) for v in by_model.values() if isinstance(v, dict))
    err_count = sum(1 for tc in tool_calls if str(tc.status).endswith("error"))
    lat_ms = sum(int(tc.latency_ms or 0) for tc in tool_calls)
    return MessageTraceSummary(
        message_id=msg.id,
        trace_id=f"legacy-{msg.id}" if (usage or tool_calls) else None,
        span_count=len(tool_calls) + len(by_model),
        llm_calls=llm_calls,
        tool_calls=len(tool_calls),
        error_count=err_count,
        total_latency_ms=lat_ms,
        input_tokens=int(usage.get("input_tokens") or 0),
        output_tokens=int(usage.get("output_tokens") or 0),
        thinking_tokens=int(usage.get("thinking_tokens") or 0),
        total_tokens=int(usage.get("total_tokens") or 0),
        estimated_cost_usd=float(usage.get("estimated_cost_usd") or 0.0),
        has_detailed_spans=False,
    )


@router.get("/sessions/{session_id}/traces", response_model=list[MessageTraceSummary])
def list_session_traces(session_id: uuid.UUID, db: DBSession = Depends(get_db)):
    if not crud.get_session(db, session_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")

    messages = crud.list_messages_for_session(db, session_id)
    span_summaries = crud.list_session_trace_summaries(db, session_id)
    results: list[MessageTraceSummary] = []

    for msg in messages:
        role_val = msg.role.value if hasattr(msg.role, "value") else str(msg.role)
        if role_val != MessageRole.assistant.value:
            continue
        if msg.id in span_summaries:
            results.append(MessageTraceSummary(**span_summaries[msg.id]))
        else:
            tool_calls = crud.list_tool_calls_for_message(db, msg.id)
            results.append(_build_legacy_summary(msg, tool_calls))
    return results


@router.get("/messages/{message_id}/trace", response_model=MessageTraceDetail)
def get_message_trace(message_id: uuid.UUID, db: DBSession = Depends(get_db)):
    msg = crud.get_message(db, message_id)
    if not msg:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")

    tool_calls = crud.list_tool_calls_for_message(db, message_id)
    events = crud.list_events_for_message(db, message_id)
    span_rows = crud.list_spans_for_message(db, message_id)

    graph_state: dict[str, Any] | None = None
    if span_rows:
        spans = [TraceSpanOut.model_validate(s) for s in span_rows]
        state_spans = [s for s in span_rows if s.span_type == "state" and isinstance(s.outputs, dict)]
        if state_spans:
            graph_state = state_spans[-1].outputs
        span_summaries = crud.list_session_trace_summaries(db, msg.session_id)
        summary_dict = span_summaries.get(message_id)
        summary = (
            MessageTraceSummary(**summary_dict)
            if summary_dict
            else _build_legacy_summary(msg, tool_calls)
        )
        if summary.tool_calls == 0 and tool_calls:
            summary.tool_calls = len(tool_calls)
        trace_id = span_rows[0].trace_id
        langsmith_url: str | None = None
        for s in span_rows:
            if isinstance(s.meta, dict) and s.meta.get("langsmith_url"):
                langsmith_url = str(s.meta["langsmith_url"])
                break
    else:
        spans = _synthesize_fallback_spans(msg, tool_calls)
        summary = _build_legacy_summary(msg, tool_calls)
        trace_id = summary.trace_id
        langsmith_url = None

    return MessageTraceDetail(
        message_id=msg.id,
        session_id=msg.session_id,
        trace_id=trace_id,
        langsmith_url=langsmith_url,
        summary=summary,
        graph_state=graph_state,
        spans=spans,
        tool_calls=[
            {
                "id": str(tc.id),
                "tool_name": tc.tool_name,
                "status": tc.status.value if hasattr(tc.status, "value") else str(tc.status),
                "fragment_id": tc.fragment_id,
                "latency_ms": tc.latency_ms,
                "arguments": tc.arguments,
                "result": tc.result,
                "error": tc.error,
                "created_at": tc.created_at.isoformat() if tc.created_at else None,
            }
            for tc in tool_calls
        ],
        events=[
            {
                "id": str(ev.id),
                "event_type": ev.event_type.value if hasattr(ev.event_type, "value") else str(ev.event_type),
                "payload": ev.payload,
                "latency_ms": ev.latency_ms,
                "seq": ev.seq,
                "created_at": ev.created_at.isoformat() if ev.created_at else None,
            }
            for ev in events
        ],
    )
