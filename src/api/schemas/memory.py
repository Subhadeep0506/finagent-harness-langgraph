from pydantic import BaseModel, Field


class MemoryNoteCreate(BaseModel):
    user_id: str = "default"
    text: str = Field(..., min_length=1)
    id: str | None = None


class MemoryNoteUpdate(BaseModel):
    user_id: str = "default"
    text: str = Field(..., min_length=1)


class MemoryNoteResponse(BaseModel):
    id: str
    text: str
    updated_at: str = ""


class MemoryNotesSyncRequest(BaseModel):
    user_id: str = "default"
    notes: list[MemoryNoteResponse] = Field(default_factory=list)


class ContextFileCreate(BaseModel):
    user_id: str = "default"
    id: str | None = None
    name: str = Field(..., min_length=1)
    size: int = Field(default=0, ge=0)
    type: str = "application/octet-stream"


class ContextFileUpdate(BaseModel):
    user_id: str = "default"
    name: str = Field(..., min_length=1)
    size: int = Field(default=0, ge=0)
    type: str = "application/octet-stream"


class ContextFileResponse(BaseModel):
    id: str
    name: str
    size: int = 0
    type: str = "application/octet-stream"
    updated_at: str = ""
