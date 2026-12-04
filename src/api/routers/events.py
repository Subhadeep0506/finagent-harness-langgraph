"""FastAPI router for Event trace endpoints."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session as DBSession

from src.api.schemas.trace import EventCreate, EventOut
from src import crud
from src.db.session import get_db
from src.model.enums import EventType

router = APIRouter(prefix="/sessions/{session_id}/events", tags=["Events"])


@router.post("/", response_model=EventOut, status_code=status.HTTP_201_CREATED)
def create_event(
    session_id: uuid.UUID,
    body: EventCreate,
    db: DBSession = Depends(get_db),
):
    if not crud.get_session(db, session_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return crud.create_event(
        db,
        session_id=session_id,
        event_type=body.event_type,
        message_id=body.message_id,
        payload=body.payload,
        latency_ms=body.latency_ms,
        trace_id=body.trace_id,
        seq=body.seq,
    )


@router.get("/", response_model=list[EventOut])
def list_events(
    session_id: uuid.UUID,
    event_type: EventType | None = None,
    limit: int = 500,
    db: DBSession = Depends(get_db),
):
    return crud.list_events_for_session(db, session_id, event_type=event_type, limit=limit)


@router.get("/message/{message_id}", response_model=list[EventOut])
def list_events_for_message(
    session_id: uuid.UUID,
    message_id: uuid.UUID,
    db: DBSession = Depends(get_db),
):
    """Return all trace events tied to a specific assistant message."""
    return crud.list_events_for_message(db, message_id)


@router.get("/{event_id}", response_model=EventOut)
def get_event(
    session_id: uuid.UUID,
    event_id: uuid.UUID,
    db: DBSession = Depends(get_db),
):
    event = crud.get_event(db, event_id)
    if not event:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Event not found")
    return event
