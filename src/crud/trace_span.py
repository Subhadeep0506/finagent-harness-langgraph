import uuid
from typing import Any

from sqlalchemy import asc, select, update
from sqlalchemy.orm import Session as DBSession

from src.model.trace_span import TraceSpan


def bulk_create_trace_spans(db: DBSession, spans: list[dict[str, Any]]) -> list[TraceSpan]:
    rows = [TraceSpan(**span) for span in spans]
    if not rows:
        return []
    db.add_all(rows)
    db.commit()
    return rows


def list_spans_for_message(db: DBSession, message_id: uuid.UUID) -> list[TraceSpan]:
    stmt = (
        select(TraceSpan)
        .where(TraceSpan.message_id == message_id)
        .order_by(asc(TraceSpan.started_at), asc(TraceSpan.seq))
    )
    return list(db.scalars(stmt).all())


def list_spans_for_session(db: DBSession, session_id: uuid.UUID) -> list[TraceSpan]:
    stmt = (
        select(TraceSpan)
        .where(TraceSpan.session_id == session_id)
        .order_by(asc(TraceSpan.started_at), asc(TraceSpan.seq))
    )
    return list(db.scalars(stmt).all())


def list_session_trace_summaries(db: DBSession, session_id: uuid.UUID) -> dict[uuid.UUID, dict[str, Any]]:
    spans = list_spans_for_session(db, session_id)
    grouped: dict[uuid.UUID, list[TraceSpan]] = {}
    for span in spans:
        if span.message_id is None:
            continue
        grouped.setdefault(span.message_id, []).append(span)

    summaries: dict[uuid.UUID, dict[str, Any]] = {}
    for msg_id, items in grouped.items():
        non_state = [s for s in items if s.span_type != "state"]
        start_times = [s.started_at for s in non_state if s.started_at is not None]
        end_times = [s.ended_at for s in non_state if s.ended_at is not None]
        if start_times and end_times:
            wall_ms = int(max(0.0, (max(end_times) - min(start_times)).total_seconds() * 1000))
        else:
            wall_ms = sum(int(s.latency_ms or 0) for s in non_state if s.parent_span_id is None) or max(
                (int(s.latency_ms or 0) for s in non_state), default=0
            )
        llm_items = [s for s in non_state if s.span_type == "llm"]
        summaries[msg_id] = {
            "message_id": msg_id,
            "trace_id": items[0].trace_id,
            "span_count": len(non_state),
            "llm_calls": len(llm_items),
            "tool_calls": sum(1 for s in non_state if s.span_type == "tool"),
            "error_count": sum(1 for s in non_state if s.status == "error"),
            "total_latency_ms": wall_ms,
            "input_tokens": sum(s.input_tokens for s in llm_items),
            "output_tokens": sum(s.output_tokens for s in llm_items),
            "thinking_tokens": sum(s.thinking_tokens for s in llm_items),
            "total_tokens": sum(s.total_tokens for s in llm_items),
            "estimated_cost_usd": round(sum(s.estimated_cost_usd for s in llm_items), 8),
            "has_detailed_spans": True,
        }
    return summaries


def link_orphaned_spans_to_message(db: DBSession, trace_id: str, message_id: uuid.UUID) -> int:
    stmt = (
        update(TraceSpan)
        .where(TraceSpan.trace_id == trace_id, TraceSpan.message_id.is_(None))
        .values(message_id=message_id)
    )
    res = db.execute(stmt)
    db.commit()
    return int(res.rowcount or 0)
