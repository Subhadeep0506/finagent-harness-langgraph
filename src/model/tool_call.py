"""ToolCall table — individual tool/function calls made by the LLM."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, Text, Uuid, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.db.session import Base
from src.model.enums import ToolCallStatus


class ToolCall(Base):
    """
    Records each individual tool/function call invoked during a pipeline run.

    One assistant Message can trigger multiple ToolCalls (parallel waves).

    `tool_name`     — e.g. "text_to_sql", "footnote_rag", "python_executor", "web_search"
    `call_id`       — the LLM-assigned call ID (matches OpenAI function_call.id format)
    `arguments`     — JSONB of the input arguments passed to the tool
    `result`        — JSONB of the tool's output (null while running)
    `error`         — error message string if status = error
    `latency_ms`    — total round-trip time for this tool call
    `fragment_id`   — the QueryFragment ID this call belongs to (for DAG tracing)
    """

    __tablename__ = "tool_calls"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    message_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("messages.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    tool_name: Mapped[str] = mapped_column(Text, nullable=False, index=True)
    call_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[ToolCallStatus] = mapped_column(
        Text, nullable=False, default=ToolCallStatus.pending
    )
    arguments: Mapped[dict | None] = mapped_column(JSON().with_variant(JSONB(), "postgresql"), nullable=True)
    result: Mapped[dict | None] = mapped_column(JSON().with_variant(JSONB(), "postgresql"), nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    fragment_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
        nullable=False,
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Relationships
    message: Mapped["Message"] = relationship("Message", back_populates="tool_calls")  # noqa: F821

    def __repr__(self) -> str:
        return f"<ToolCall id={self.id} tool={self.tool_name} status={self.status}>"
