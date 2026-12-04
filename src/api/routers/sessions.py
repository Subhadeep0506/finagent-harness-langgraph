"""FastAPI router for Session (conversation thread) CRUD endpoints."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session as DBSession

from src.api.schemas.session import (
    PinEntityRequest,
    SessionCreate,
    SessionOut,
    SessionUpdate,
    UnpinEntityRequest,
)
from src import crud
from src.db.session import get_db

router = APIRouter(prefix="/sessions", tags=["Sessions"])


def _get_session_or_404(db: DBSession, session_id: uuid.UUID):
    session = crud.get_session(db, session_id)
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return session


@router.post("/", response_model=SessionOut, status_code=status.HTTP_201_CREATED)
def create_session(body: SessionCreate, user_id: uuid.UUID, db: DBSession = Depends(get_db)):
    """Create a new conversation session for the given user."""
    return crud.create_session(
        db,
        user_id=user_id,
        title=body.title,
        pinned_entities=body.pinned_entities,
        session_meta=body.session_meta,
    )


@router.get("/", response_model=list[SessionOut])
def list_sessions(user_id: uuid.UUID, skip: int = 0, limit: int = 50, db: DBSession = Depends(get_db)):
    return crud.list_sessions_for_user(db, user_id, skip=skip, limit=limit)


@router.get("/{session_id}", response_model=SessionOut)
def get_session(session_id: uuid.UUID, db: DBSession = Depends(get_db)):
    return _get_session_or_404(db, session_id)


@router.put("/{session_id}", response_model=SessionOut)
def update_session(session_id: uuid.UUID, body: SessionUpdate, db: DBSession = Depends(get_db)):
    session = _get_session_or_404(db, session_id)
    return crud.update_session(db, session, **body.model_dump(exclude_none=True))


@router.post("/{session_id}/pin", response_model=SessionOut)
def pin_entity(session_id: uuid.UUID, body: PinEntityRequest, db: DBSession = Depends(get_db)):
    """Pin/update an entity in the session's short-term memory context."""
    session = _get_session_or_404(db, session_id)
    return crud.pin_entity(db, session, body.entity)


@router.post("/{session_id}/unpin", response_model=SessionOut)
def unpin_entity(session_id: uuid.UUID, body: UnpinEntityRequest, db: DBSession = Depends(get_db)):
    """Remove an entity from the session's pinned context by CIK."""
    session = _get_session_or_404(db, session_id)
    return crud.unpin_entity(db, session, body.cik)


@router.delete("/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_session(session_id: uuid.UUID, db: DBSession = Depends(get_db)):
    session = _get_session_or_404(db, session_id)
    crud.delete_session(db, session)
