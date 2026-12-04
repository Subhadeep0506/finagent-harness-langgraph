"""FastAPI router for ToolCall endpoints."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session as DBSession

from src.api.schemas.trace import ToolCallCreate, ToolCallOut, ToolCallUpdate
from src import crud
from src.db.session import get_db
from src.model.enums import ToolCallStatus

router = APIRouter(prefix="/messages/{message_id}/tool-calls", tags=["Tool Calls"])


def _get_tc_or_404(db: DBSession, tool_call_id: uuid.UUID):
    tc = crud.get_tool_call(db, tool_call_id)
    if not tc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="ToolCall not found")
    return tc


@router.post("/", response_model=ToolCallOut, status_code=status.HTTP_201_CREATED)
def create_tool_call(
    message_id: uuid.UUID,
    body: ToolCallCreate,
    db: DBSession = Depends(get_db),
):
    if not crud.get_message(db, message_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
    return crud.create_tool_call(
        db,
        message_id=message_id,
        tool_name=body.tool_name,
        arguments=body.arguments,
        call_id=body.call_id,
        fragment_id=body.fragment_id,
    )


@router.get("/", response_model=list[ToolCallOut])
def list_tool_calls(message_id: uuid.UUID, db: DBSession = Depends(get_db)):
    return crud.list_tool_calls_for_message(db, message_id)


@router.get("/{tool_call_id}", response_model=ToolCallOut)
def get_tool_call(
    message_id: uuid.UUID,
    tool_call_id: uuid.UUID,
    db: DBSession = Depends(get_db),
):
    return _get_tc_or_404(db, tool_call_id)


@router.patch("/{tool_call_id}", response_model=ToolCallOut)
def update_tool_call(
    message_id: uuid.UUID,
    tool_call_id: uuid.UUID,
    body: ToolCallUpdate,
    db: DBSession = Depends(get_db),
):
    """Update a tool call's status and result once it completes or errors."""
    tc = _get_tc_or_404(db, tool_call_id)
    if body.status == ToolCallStatus.success and body.result is not None:
        return crud.complete_tool_call(db, tc, result=body.result, latency_ms=body.latency_ms)
    elif body.status == ToolCallStatus.error:
        return crud.fail_tool_call(db, tc, error=body.error or "unknown error", latency_ms=body.latency_ms)
    elif body.status == ToolCallStatus.timeout:
        return crud.timeout_tool_call(db, tc)
    elif body.status == ToolCallStatus.running:
        return crud.mark_tool_call_running(db, tc)
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Unhandled status transition",
    )


@router.delete("/{tool_call_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_tool_call(
    message_id: uuid.UUID,
    tool_call_id: uuid.UUID,
    db: DBSession = Depends(get_db),
):
    tc = _get_tc_or_404(db, tool_call_id)
    crud.delete_tool_call(db, tc)
