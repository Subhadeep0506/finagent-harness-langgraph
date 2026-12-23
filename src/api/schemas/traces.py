import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class TraceSpanOut(BaseModel):
    model_config = {"from_attributes": True}

    id: uuid.UUID
    trace_id: str
    parent_span_id: uuid.UUID | None = None
    session_id: uuid.UUID
    message_id: uuid.UUID | None = None
    name: str
    span_type: str
    status: str = "ok"
    model_name: str | None = None
    started_at: datetime
    ended_at: datetime | None = None
    latency_ms: int | None = None
    input_tokens: int = 0
    output_tokens: int = 0
    thinking_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0
    inputs: dict[str, Any] | None = None
    outputs: dict[str, Any] | None = None
    error: str | None = None
    meta: dict[str, Any] | None = None
    seq: int = 0


class MessageTraceSummary(BaseModel):
    message_id: uuid.UUID
    trace_id: str | None = None
    span_count: int = 0
    llm_calls: int = 0
    tool_calls: int = 0
    error_count: int = 0
    total_latency_ms: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    thinking_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0
    has_detailed_spans: bool = False


class MessageTraceDetail(BaseModel):
    message_id: uuid.UUID
    session_id: uuid.UUID
    trace_id: str | None = None
    langsmith_url: str | None = None
    summary: MessageTraceSummary
    graph_state: dict[str, Any] | None = None
    spans: list[TraceSpanOut] = Field(default_factory=list)
    tool_calls: list[dict[str, Any]] = Field(default_factory=list)
    events: list[dict[str, Any]] = Field(default_factory=list)
