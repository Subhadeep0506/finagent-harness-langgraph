"""CRUD operations for the Message model."""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from src.model.enums import MessageRole
from src.model.message import Message


def get_message(db: DBSession, message_id: uuid.UUID) -> Message | None:
    return db.get(Message, message_id)


def list_messages_for_session(
    db: DBSession,
    session_id: uuid.UUID,
    skip: int = 0,
    limit: int = 100,
) -> list[Message]:
    stmt = (
        select(Message)
        .where(Message.session_id == session_id)
        .order_by(Message.created_at.asc())
        .offset(skip)
        .limit(limit)
    )
    return list(db.scalars(stmt).all())


def create_message(
    db: DBSession,
    *,
    session_id: uuid.UUID,
    role: MessageRole,
    content: str | None = None,
    tool_name: str | None = None,
    tool_call_id: str | None = None,
    citations: list | None = None,
    chart_payload: dict | None = None,
    token_count: int | None = None,
) -> Message:
    message = Message(
        session_id=session_id,
        role=role,
        content=content,
        tool_name=tool_name,
        tool_call_id=tool_call_id,
        citations=citations,
        chart_payload=chart_payload,
        token_count=token_count,
    )
    db.add(message)
    db.commit()
    db.refresh(message)
    return message


def update_message(
    db: DBSession,
    message: Message,
    *,
    content: str | None = None,
    citations: list | None = None,
    chart_payload: dict | None = None,
    token_count: int | None = None,
) -> Message:
    if content is not None:
        message.content = content
    if citations is not None:
        message.citations = citations
    if chart_payload is not None:
        message.chart_payload = chart_payload
    if token_count is not None:
        message.token_count = token_count
    db.commit()
    db.refresh(message)
    return message


def delete_message(db: DBSession, message: Message) -> None:
    db.delete(message)
    db.commit()


def delete_messages_for_session(db: DBSession, session_id: uuid.UUID) -> int:
    """Delete all messages for a session. Returns count deleted."""
    messages = list_messages_for_session(db, session_id, limit=10_000)
    count = len(messages)
    for m in messages:
        db.delete(m)
    db.commit()
    return count
