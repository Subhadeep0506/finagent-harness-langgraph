import operator
from enum import Enum
from typing import Annotated, Any, NotRequired, TypedDict

from pydantic import BaseModel, Field


class ExecutionStatus(str, Enum):
    SUCCESS = "success"
    CACHED = "cached"
    NEEDS_CLARIFICATION = "needs_clarification"
    PENDING_TOOL = "pending_tool"
    ERROR = "error"


class TaskExecutionResult(BaseModel):
    task_id: str = ""
    fragment_id: str
    action: str
    status: ExecutionStatus
    output: Any = None
    summary: str = ""
    citations: list[dict[str, Any]] = Field(default_factory=list)
    tool_calls: list[dict[str, Any]] = Field(default_factory=list)
    error: str | None = None
    latency_ms: int = 0


class ExecutorLLMOutput(BaseModel):
    summary: str
    output: Any = None
    citations: list[dict[str, Any]] = Field(default_factory=list)
    proposed_query: str | None = None


class ExecutorInput(TypedDict):
    execution_waves: list[dict[str, Any]]
    fragments: NotRequired[list[dict[str, Any]]]
    query: NotRequired[str]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]
    current_date: NotRequired[str]
    current_year: NotRequired[int]
    latest_db_filing_date: NotRequired[str | None]


class ExecutorOutputState(TypedDict):
    execution_results: list[dict[str, Any]]


class ExecutorState(TypedDict):
    execution_waves: list[dict[str, Any]]
    fragments: NotRequired[list[dict[str, Any]]]
    query: NotRequired[str]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]
    current_date: NotRequired[str]
    current_year: NotRequired[int]
    latest_db_filing_date: NotRequired[str | None]
    current_wave_index: NotRequired[int]
    raw_results: Annotated[list[dict[str, Any]], operator.add]
    execution_results: NotRequired[list[dict[str, Any]]]


class ExecutorWorkerState(TypedDict):
    task: dict[str, Any]
    wave: int
    index: int
    fragment: dict[str, Any]
    upstream_results: list[dict[str, Any]]
    query: str
    history: list[dict[str, Any]]
    active_context: dict[str, Any]
    current_date: NotRequired[str]
    current_year: NotRequired[int]
    latest_db_filing_date: NotRequired[str | None]
