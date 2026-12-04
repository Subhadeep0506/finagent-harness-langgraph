"""CRUD operations for the Approval model."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from src.model.approval import Approval
from src.model.enums import ApprovalStatus


def get_approval(db: DBSession, approval_id: uuid.UUID) -> Approval | None:
    return db.get(Approval, approval_id)


def list_approvals_for_session(
    db: DBSession,
    session_id: uuid.UUID,
    status: ApprovalStatus | None = None,
) -> list[Approval]:
    stmt = select(Approval).where(Approval.session_id == session_id)
    if status is not None:
        stmt = stmt.where(Approval.status == status)
    stmt = stmt.order_by(Approval.created_at.asc())
    return list(db.scalars(stmt).all())


def get_pending_approval(
    db: DBSession, session_id: uuid.UUID
) -> Approval | None:
    """Return the oldest pending approval for a session, if any."""
    stmt = (
        select(Approval)
        .where(Approval.session_id == session_id, Approval.status == ApprovalStatus.pending)
        .order_by(Approval.created_at.asc())
        .limit(1)
    )
    return db.scalars(stmt).first()


def create_approval(
    db: DBSession,
    *,
    session_id: uuid.UUID,
    prompt: str,
    message_id: uuid.UUID | None = None,
    payload: dict | None = None,
    expires_at: datetime | None = None,
) -> Approval:
    approval = Approval(
        session_id=session_id,
        message_id=message_id,
        status=ApprovalStatus.pending,
        prompt=prompt,
        payload=payload,
        expires_at=expires_at,
    )
    db.add(approval)
    db.commit()
    db.refresh(approval)
    return approval


def resolve_approval(
    db: DBSession,
    approval: Approval,
    *,
    status: ApprovalStatus,
    response: str | None = None,
) -> Approval:
    """Mark an approval as approved / rejected with an optional user response."""
    approval.status = status
    approval.response = response
    approval.resolved_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(approval)
    return approval


def expire_stale_approvals(db: DBSession) -> int:
    """Auto-expire pending approvals whose `expires_at` is in the past."""
    now = datetime.now(timezone.utc)
    stmt = select(Approval).where(
        Approval.status == ApprovalStatus.pending,
        Approval.expires_at != None,  # noqa: E711
        Approval.expires_at < now,
    )
    stale = list(db.scalars(stmt).all())
    for a in stale:
        a.status = ApprovalStatus.expired
        a.resolved_at = now
    db.commit()
    return len(stale)


def delete_approval(db: DBSession, approval: Approval) -> None:
    db.delete(approval)
    db.commit()
