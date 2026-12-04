import uuid
from datetime import datetime
from pydantic import BaseModel, Field
from src.model.enums import MessageRole


class MessageCreate(BaseModel):
    role: MessageRole
    content: str | None = None
    tool_name: str | None = None
    tool_call_id: str | None = None
    citations: list | None = None
    chart_payload: dict | None = None
    token_count: int | None = None


class MessageUpdate(BaseModel):
    content: str | None = None
    citations: list | None = None
    chart_payload: dict | None = None
    token_count: int | None = None


class MessageOut(BaseModel):
    id: uuid.UUID
    session_id: uuid.UUID
    role: MessageRole
    content: str | None
    tool_name: str | None
    tool_call_id: str | None
    citations: list | None
    chart_payload: dict | None
    token_count: int | None
    created_at: datetime

    model_config = {"from_attributes": True}
