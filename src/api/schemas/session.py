import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class SessionCreate(BaseModel):
    title: str | None = Field(default=None, max_length=512)
    pinned_entities: list[dict] | None = None
    session_meta: dict | None = None


class SessionUpdate(BaseModel):
    title: str | None = Field(default=None, max_length=512)
    session_meta: dict | None = None


class PinEntityRequest(BaseModel):
    entity: dict = Field(
        ...,
        description='Entity dict: {"cik": int, "ticker": str, "name": str, "periods": [str]}'
    )


class UnpinEntityRequest(BaseModel):
    cik: int


class SessionOut(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    title: str | None
    pinned_entities: list | None
    session_meta: dict | None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}
