import uuid
from datetime import datetime
from pydantic import BaseModel, Field
from src.model.enums import EventType, ToolCallStatus


class EventCreate(BaseModel):
    event_type: EventType
    message_id: uuid.UUID | None = None
    payload: dict | None = None
    latency_ms: int | None = None
    trace_id: str | None = None
    seq: int | None = None


class EventOut(BaseModel):
    id: uuid.UUID
    session_id: uuid.UUID
    message_id: uuid.UUID | None
    event_type: EventType
    payload: dict | None
    latency_ms: int | None
    seq: int | None
    trace_id: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


class ToolCallCreate(BaseModel):
    tool_name: str = Field(..., min_length=1)
    arguments: dict | None = None
    call_id: str | None = None
    fragment_id: str | None = None


class ToolCallUpdate(BaseModel):
    status: ToolCallStatus
    result: dict | None = None
    error: str | None = None
    latency_ms: int | None = None


class ToolCallOut(BaseModel):
    id: uuid.UUID
    message_id: uuid.UUID
    tool_name: str
    call_id: str | None
    status: ToolCallStatus
    arguments: dict | None
    result: dict | None
    error: str | None
    latency_ms: int | None
    fragment_id: str | None
    created_at: datetime
    completed_at: datetime | None

    model_config = {"from_attributes": True}
