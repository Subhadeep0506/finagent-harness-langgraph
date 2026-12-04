import uuid
from datetime import datetime
from pydantic import BaseModel, EmailStr, Field


class UserCreate(BaseModel):
    email: EmailStr
    name: str = Field(..., min_length=1, max_length=255)
    password: str = Field(..., min_length=8)
    settings: dict | None = None


class UserUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    password: str | None = Field(default=None, min_length=8)
    settings: dict | None = None


class UserSettingsPatch(BaseModel):
    """Partial settings update — merged into existing settings dict."""
    patch: dict = Field(..., description="Key-value pairs to merge into user settings")


class UserOut(BaseModel):
    id: uuid.UUID
    email: str
    name: str
    settings: dict | None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}
