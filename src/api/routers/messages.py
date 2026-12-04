"""FastAPI router for Message CRUD endpoints."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session as DBSession

from src.api.schemas.message import MessageCreate, MessageOut, MessageUpdate
from src import crud
from src.db.session import get_db

router = APIRouter(prefix="/sessions/{session_id}/messages", tags=["Messages"])


def _get_message_or_404(db: DBSession, message_id: uuid.UUID):
    message = crud.get_message(db, message_id)
    if not message:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
    return message


@router.post("/", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
def create_message(
    session_id: uuid.UUID,
    body: MessageCreate,
    db: DBSession = Depends(get_db),
):
    # Ensure session exists
    if not crud.get_session(db, session_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return crud.create_message(
        db,
        session_id=session_id,
        **body.model_dump(),
    )


@router.get("/", response_model=list[MessageOut])
def list_messages(
    session_id: uuid.UUID,
    skip: int = 0,
    limit: int = 100,
    db: DBSession = Depends(get_db),
):
    return crud.list_messages_for_session(db, session_id, skip=skip, limit=limit)


@router.get("/{message_id}", response_model=MessageOut)
def get_message(
    session_id: uuid.UUID,
    message_id: uuid.UUID,
    db: DBSession = Depends(get_db),
):
    return _get_message_or_404(db, message_id)


@router.patch("/{message_id}", response_model=MessageOut)
def update_message(
    session_id: uuid.UUID,
    message_id: uuid.UUID,
    body: MessageUpdate,
    db: DBSession = Depends(get_db),
):
    """Finalise a streamed message — update content, citations, token count."""
    message = _get_message_or_404(db, message_id)
    return crud.update_message(db, message, **body.model_dump(exclude_none=True))


@router.delete("/{message_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_message(
    session_id: uuid.UUID,
    message_id: uuid.UUID,
    db: DBSession = Depends(get_db),
):
    message = _get_message_or_404(db, message_id)
    crud.delete_message(db, message)
