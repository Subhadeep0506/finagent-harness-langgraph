from typing import Any, NotRequired, TypedDict
from pydantic import BaseModel, Field


class QueryFragment(BaseModel):
    fragment_id: str = Field(..., description="Unique fragment identifier, e.g. 'f1', 'f2'.")
    query: str = Field(..., min_length=1, description="Atomic query or directive fragment.")
    priority: int = Field(..., ge=1, description="Execution priority (1 = highest/first; equal values run in parallel).")
    depends_on: list[str] = Field(default_factory=list, description="Fragment IDs that must resolve before this fragment.")


class DissectOutput(BaseModel):
    fragments: list[QueryFragment] = Field(..., min_length=1)


class DissectInput(TypedDict):
    query: str
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]
    current_date: NotRequired[str]
    current_year: NotRequired[int]
    latest_db_filing_date: NotRequired[str | None]


class DissectOutputState(TypedDict):
    fragments: list[dict[str, Any]]


class DissectState(TypedDict):
    query: str
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]
    current_date: NotRequired[str]
    current_year: NotRequired[int]
    latest_db_filing_date: NotRequired[str | None]
    fragments: NotRequired[list[dict[str, Any]]]
