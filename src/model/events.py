"""Event table — execution trace events emitted during pipeline runs."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, Text, Uuid, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.db.session import Base
from src.model.enums import EventType



class Event(Base):
    """
    A single trace event emitted by the LangGraph pipeline.

    Every SSE frame the backend streams to the UI can be persisted here so the
    Right Drawer can be re-hydrated for any historical session.

    `event_type`   — discriminator (see EventType enum)
    `payload`      — structured JSON specific to the event type, e.g.:
                       cache_hit  → {"fragment_id": "...", "similarity": 0.97}
                       sql_generated → {"sql": "SELECT ...", "node": "text_to_sql"}
                       wave_complete → {"wave": 2, "fragment_ids": [...]}
    `latency_ms`   — wall-clock duration of the step that emitted this event
    `seq`          — monotonic sequence number within a session for ordering SSE replay
    `trace_id`     — optional top-level request trace ID (for distributed tracing)
    """

    __tablename__ = "events"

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
        index=True,
    )
    event_type: Mapped[EventType] = mapped_column(Text, nullable=False, index=True)
    payload: Mapped[dict | None] = mapped_column(JSON().with_variant(JSONB(), "postgresql"), nullable=True)
    latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    seq: Mapped[int | None] = mapped_column(Integer, nullable=True)
    trace_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
        nullable=False,
        index=True,
    )

    # Relationships
    session: Mapped["Session"] = relationship("Session", back_populates="events")  # noqa: F821
    message: Mapped["Message | None"] = relationship("Message", back_populates="events")  # noqa: F821

    def __repr__(self) -> str:
        return f"<Event id={self.id} type={self.event_type} session_id={self.session_id}>"
