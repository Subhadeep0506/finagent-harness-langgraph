import uuid
from datetime import datetime
from pydantic import BaseModel, Field
from src.model.enums import ApprovalStatus


class ApprovalCreate(BaseModel):
    prompt: str = Field(..., min_length=1)
    message_id: uuid.UUID | None = None
    payload: dict | None = None
    expires_at: datetime | None = None


class ApprovalResolve(BaseModel):
    status: ApprovalStatus = Field(..., description="approved | rejected | expired")
    response: str | None = None


class ApprovalOut(BaseModel):
    id: uuid.UUID
    session_id: uuid.UUID
    message_id: uuid.UUID | None
    status: ApprovalStatus
    prompt: str
    response: str | None
    payload: dict | None
    created_at: datetime
    resolved_at: datetime | None
    expires_at: datetime | None

    model_config = {"from_attributes": True}
