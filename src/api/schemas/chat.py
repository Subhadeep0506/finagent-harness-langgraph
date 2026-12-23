from typing import Any, Literal

from pydantic import BaseModel, Field


class ContextTag(BaseModel):
    kind: Literal["company", "period", "filing"]
    label: str
    cik: str | None = None
    fy: int | None = None
    fp: str | None = None
    form: str | None = None


class ChatRequest(BaseModel):
    thread_id: str = Field(..., min_length=1)
    query: str = Field(..., min_length=1)
    display_query: str | None = None
    tags: list[ContextTag] = Field(default_factory=list)
    user_id: str | None = None
    scope_id: str | None = None
    active_context: dict[str, Any] | None = None
    force_refresh: bool = False
    require_plan_approval: bool | None = None
    require_execution_approval: bool | None = None


class ChatResumeRequest(BaseModel):
    thread_id: str = Field(..., min_length=1)
    response: Any


class ChatStateResponse(BaseModel):
    thread_id: str
    status: Literal["completed", "interrupted", "aborted", "not_found"]
    interrupt: dict[str, Any] | None = None
    answer: str = ""
    citations: list[dict[str, Any]] = Field(default_factory=list)
    chart_payload: dict[str, Any] | None = None
    follow_up_suggestions: list[str] = Field(default_factory=list)
    active_context: dict[str, Any] = Field(default_factory=dict)
    execution_results: list[dict[str, Any]] = Field(default_factory=list)
    history: list[dict[str, Any]] = Field(default_factory=list)
    usage: dict[str, Any] | None = None
    message_id: str | None = None
