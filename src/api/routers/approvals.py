"""FastAPI router for Approval CRUD endpoints."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session as DBSession

from src.api.schemas.approval import ApprovalCreate, ApprovalOut, ApprovalResolve
from src import crud
from src.db.session import get_db
from src.model.enums import ApprovalStatus

router = APIRouter(prefix="/sessions/{session_id}/approvals", tags=["Approvals"])


def _get_approval_or_404(db: DBSession, approval_id: uuid.UUID):
    approval = crud.get_approval(db, approval_id)
    if not approval:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Approval not found")
    return approval


@router.post("/", response_model=ApprovalOut, status_code=status.HTTP_201_CREATED)
def create_approval(
    session_id: uuid.UUID,
    body: ApprovalCreate,
    db: DBSession = Depends(get_db),
):
    if not crud.get_session(db, session_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return crud.create_approval(
        db,
        session_id=session_id,
        prompt=body.prompt,
        message_id=body.message_id,
        payload=body.payload,
        expires_at=body.expires_at,
    )


@router.get("/", response_model=list[ApprovalOut])
def list_approvals(
    session_id: uuid.UUID,
    status_filter: ApprovalStatus | None = None,
    db: DBSession = Depends(get_db),
):
    return crud.list_approvals_for_session(db, session_id, status=status_filter)


@router.get("/pending", response_model=ApprovalOut | None)
def get_pending_approval(session_id: uuid.UUID, db: DBSession = Depends(get_db)):
    """Return the oldest pending approval, or null if none exists."""
    return crud.get_pending_approval(db, session_id)


@router.get("/{approval_id}", response_model=ApprovalOut)
def get_approval(
    session_id: uuid.UUID,
    approval_id: uuid.UUID,
    db: DBSession = Depends(get_db),
):
    return _get_approval_or_404(db, approval_id)


@router.post("/{approval_id}/resolve", response_model=ApprovalOut)
def resolve_approval(
    session_id: uuid.UUID,
    approval_id: uuid.UUID,
    body: ApprovalResolve,
    db: DBSession = Depends(get_db),
):
    """Submit a user's response to an approval request."""
    approval = _get_approval_or_404(db, approval_id)
    if approval.status != ApprovalStatus.pending:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Approval is already {approval.status}",
        )
    return crud.resolve_approval(db, approval, status=body.status, response=body.response)


@router.delete("/{approval_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_approval(
    session_id: uuid.UUID,
    approval_id: uuid.UUID,
    db: DBSession = Depends(get_db),
):
    approval = _get_approval_or_404(db, approval_id)
    crud.delete_approval(db, approval)
