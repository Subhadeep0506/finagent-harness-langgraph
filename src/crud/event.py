"""CRUD operations for the Event model."""

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session as DBSession

from src.model.enums import EventType
from src.model.events import Event


def get_event(db: DBSession, event_id: uuid.UUID) -> Event | None:
    return db.get(Event, event_id)


def list_events_for_session(
    db: DBSession,
    session_id: uuid.UUID,
    event_type: EventType | None = None,
    limit: int = 500,
) -> list[Event]:
    stmt = (
        select(Event)
        .where(Event.session_id == session_id)
        .order_by(Event.created_at.asc())
        .limit(limit)
    )
    if event_type is not None:
        stmt = stmt.where(Event.event_type == event_type)
    return list(db.scalars(stmt).all())


def list_events_for_message(
    db: DBSession,
    message_id: uuid.UUID,
) -> list[Event]:
    stmt = (
        select(Event)
        .where(Event.message_id == message_id)
        .order_by(Event.seq.asc(), Event.created_at.asc())
    )
    return list(db.scalars(stmt).all())


def next_seq_for_session(db: DBSession, session_id: uuid.UUID) -> int:
    """Return the next monotonic sequence number for a session's events."""
    result = db.scalar(
        select(func.coalesce(func.max(Event.seq), 0)).where(Event.session_id == session_id)
    )
    return (result or 0) + 1


def create_event(
    db: DBSession,
    *,
    session_id: uuid.UUID,
    event_type: EventType,
    message_id: uuid.UUID | None = None,
    payload: dict | None = None,
    latency_ms: int | None = None,
    trace_id: str | None = None,
    seq: int | None = None,
) -> Event:
    if seq is None:
        seq = next_seq_for_session(db, session_id)

    event = Event(
        session_id=session_id,
        message_id=message_id,
        event_type=event_type,
        payload=payload,
        latency_ms=latency_ms,
        trace_id=trace_id,
        seq=seq,
    )
    db.add(event)
    db.commit()
    db.refresh(event)
    return event


def bulk_create_events(db: DBSession, events: list[Event]) -> list[Event]:
    """Insert multiple events in a single transaction."""
    db.add_all(events)
    db.commit()
    for e in events:
        db.refresh(e)
    return events


def delete_events_for_session(db: DBSession, session_id: uuid.UUID) -> int:
    events = list_events_for_session(db, session_id, limit=100_000)
    count = len(events)
    for e in events:
        db.delete(e)
    db.commit()
    return count
