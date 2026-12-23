"""Message table — a single turn within a session."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, Text, Uuid, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.db.session import Base
from src.model.tool_call import ToolCall
from src.model.events import Event
from src.model.enums import MessageRole


class Message(Base):
    """
    A single message within a conversation session.

    `content` is the raw text (streamed output is committed once complete).
    `citations` is a JSONB list:
        [{"id": 1, "adsh": "...", "tag": "...", "source": "sql|rag|web"}]
    `chart_payload` holds structured data for rendering inline tables/charts:
        {"type": "table|bar|sparkline", "data": [...]}
    `token_count` is recorded after the LLM finishes streaming.
    """

    __tablename__ = "messages"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    session_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("sessions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    role: Mapped[MessageRole] = mapped_column(
        Text, nullable=False
    )
    content: Mapped[str | None] = mapped_column(Text, nullable=True)
    tool_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    tool_call_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    citations: Mapped[list | None] = mapped_column(JSON().with_variant(JSONB(), "postgresql"), nullable=True)
    chart_payload: Mapped[dict | None] = mapped_column(JSON().with_variant(JSONB(), "postgresql"), nullable=True)
    token_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
        nullable=False,
        index=True,
    )

    # Relationships
    session: Mapped["Session"] = relationship("Session", back_populates="messages")  # noqa: F821
    tool_calls: Mapped[list["ToolCall"]] = relationship(  # noqa: F821
        "ToolCall", back_populates="message", cascade="all, delete-orphan"
    )
    approvals: Mapped[list["Approval"]] = relationship(  # noqa: F821
        "Approval", back_populates="message", cascade="all, delete-orphan"
    )
    events: Mapped[list["Event"]] = relationship(  # noqa: F821
        "Event", back_populates="message", cascade="all, delete-orphan"
    )

    def __repr__(self) -> str:
        return f"<Message id={self.id} role={self.role} session_id={self.session_id}>"
