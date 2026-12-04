"""CRUD operations for the ToolCall model."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from src.model.enums import ToolCallStatus
from src.model.tool_call import ToolCall


def get_tool_call(db: DBSession, tool_call_id: uuid.UUID) -> ToolCall | None:
    return db.get(ToolCall, tool_call_id)


def list_tool_calls_for_message(
    db: DBSession, message_id: uuid.UUID
) -> list[ToolCall]:
    stmt = (
        select(ToolCall)
        .where(ToolCall.message_id == message_id)
        .order_by(ToolCall.created_at.asc())
    )
    return list(db.scalars(stmt).all())


def list_tool_calls_by_fragment(
    db: DBSession, fragment_id: str
) -> list[ToolCall]:
    stmt = select(ToolCall).where(ToolCall.fragment_id == fragment_id)
    return list(db.scalars(stmt).all())


def create_tool_call(
    db: DBSession,
    *,
    message_id: uuid.UUID,
    tool_name: str,
    arguments: dict | None = None,
    call_id: str | None = None,
    fragment_id: str | None = None,
) -> ToolCall:
    tc = ToolCall(
        message_id=message_id,
        tool_name=tool_name,
        status=ToolCallStatus.pending,
        arguments=arguments,
        call_id=call_id,
        fragment_id=fragment_id,
    )
    db.add(tc)
    db.commit()
    db.refresh(tc)
    return tc


def mark_tool_call_running(db: DBSession, tc: ToolCall) -> ToolCall:
    tc.status = ToolCallStatus.running
    db.commit()
    db.refresh(tc)
    return tc


def complete_tool_call(
    db: DBSession,
    tc: ToolCall,
    *,
    result: dict,
    latency_ms: int | None = None,
) -> ToolCall:
    tc.status = ToolCallStatus.success
    tc.result = result
    tc.latency_ms = latency_ms
    tc.completed_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(tc)
    return tc


def fail_tool_call(
    db: DBSession,
    tc: ToolCall,
    *,
    error: str,
    latency_ms: int | None = None,
) -> ToolCall:
    tc.status = ToolCallStatus.error
    tc.error = error
    tc.latency_ms = latency_ms
    tc.completed_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(tc)
    return tc


def timeout_tool_call(db: DBSession, tc: ToolCall) -> ToolCall:
    tc.status = ToolCallStatus.timeout
    tc.completed_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(tc)
    return tc


def delete_tool_call(db: DBSession, tc: ToolCall) -> None:
    db.delete(tc)
    db.commit()
