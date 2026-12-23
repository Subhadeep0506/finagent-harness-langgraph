"""Approval table — human-in-the-loop approval requests."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, DateTime, ForeignKey, Text, Uuid, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.db.session import Base
from src.model.enums import ApprovalStatus
from src.model.session import Session
from src.model.message import Message


class Approval(Base):
    """
    Tracks a human-in-the-loop approval request surfaced via the modal UI.

    `prompt` is the question/confirmation shown to the user.
    `response` is the user's typed reply (if any), stored after resolution.
    `payload` is any structured context the agent attached to the request
        (e.g. the SQL query that needs sign-off, the action being approved).
    `expires_at` allows the backend to auto-expire stale approvals (e.g. after 10 min).
    """

    __tablename__ = "approvals"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    session_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("sessions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    message_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("messages.id", ondelete="SET NULL"),
        nullable=True,
    )
    status: Mapped[ApprovalStatus] = mapped_column(
        Text, nullable=False, default=ApprovalStatus.pending, index=True
    )
    prompt: Mapped[str] = mapped_column(Text, nullable=False)
    response: Mapped[str | None] = mapped_column(Text, nullable=True)
    payload: Mapped[dict | None] = mapped_column(JSON().with_variant(JSONB(), "postgresql"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
        nullable=False,
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    session: Mapped["Session"] = relationship("Session", back_populates="approvals")  # noqa: F821
    message: Mapped["Message | None"] = relationship("Message", back_populates="approvals")  # noqa: F821

    def __repr__(self) -> str:
        return f"<Approval id={self.id} status={self.status} session_id={self.session_id}>"
