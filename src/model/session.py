"""Session table — a conversation thread tied to a user."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, DateTime, ForeignKey, String, Text, Uuid, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.db.session import Base


class Session(Base):
    """
    A session is a named conversation thread.

    `pinned_entities` is a JSONB list of dicts:
        [{"cik": 320193, "ticker": "AAPL", "name": "Apple Inc.", "periods": ["2024", "2025Q3"]}]

    `metadata_` is a catch-all for any extra context (e.g. active fiscal year filter,
    bypass_cache setting used at thread level).
    """

    __tablename__ = "sessions"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    title: Mapped[str | None] = mapped_column(String(512), nullable=True)
    pinned_entities: Mapped[list | None] = mapped_column(JSON().with_variant(JSONB(), "postgresql"), nullable=True, default=list)
    session_meta: Mapped[dict | None] = mapped_column(JSON().with_variant(JSONB(), "postgresql"), nullable=True, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # Relationships
    user: Mapped["User"] = relationship("User", back_populates="sessions")  # noqa: F821
    messages: Mapped[list["Message"]] = relationship(  # noqa: F821
        "Message", back_populates="session", cascade="all, delete-orphan", order_by="Message.created_at"
    )
    events: Mapped[list["Event"]] = relationship(  # noqa: F821
        "Event", back_populates="session", cascade="all, delete-orphan"
    )
    approvals: Mapped[list["Approval"]] = relationship(  # noqa: F821
        "Approval", back_populates="session", cascade="all, delete-orphan"
    )

    def __repr__(self) -> str:
        return f"<Session id={self.id} title={self.title!r} user_id={self.user_id}>"
