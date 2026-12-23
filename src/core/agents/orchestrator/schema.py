from enum import Enum
from typing import Any, NotRequired, TypedDict

from pydantic import BaseModel, Field


class ActionType(str, Enum):
    USE_CACHE = "use_cache"
    ONTOLOGY_LOOKUP = "ontology_lookup"
    SQL_QUERY = "sql_query"
    RAG_SEARCH = "rag_search"
    PYTHON_MATH = "python_math"
    WEB_SEARCH = "web_search"
    MEMORY_WRITE = "memory_write"
    ASK_CLARIFICATION = "ask_clarification"


class TaskSpec(BaseModel):
    task_id: str = ""
    fragment_id: str
    query: str
    action: ActionType
    tools: list[str] = Field(default_factory=list)
    mode: str = "parallel"
    priority: int = Field(default=1, ge=1)
    depends_on: list[str] = Field(default_factory=list)
    context: dict[str, Any] = Field(default_factory=dict)
    instructions: str = ""
    rationale: str = ""
    scrape: bool = False


class ExecutionWave(BaseModel):
    wave: int = Field(..., ge=1)
    tasks: list[TaskSpec] = Field(default_factory=list)


class OrchestratorOutput(BaseModel):
    requires_computation: bool = False
    requires_live_web: bool = False
    execution_waves: list[ExecutionWave] = Field(default_factory=list)
    strategy_summary: str = ""


class OrchestratorInput(TypedDict):
    fragments: list[dict[str, Any]]
    planner_form: NotRequired[dict[str, Any]]
    fragment_plans: NotRequired[list[dict[str, Any]]]
    plan_summary: NotRequired[str]
    query: NotRequired[str]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]
    current_date: NotRequired[str]
    current_year: NotRequired[int]
    latest_db_filing_date: NotRequired[str | None]


class OrchestratorOutputState(TypedDict):
    execution_waves: list[dict[str, Any]]
    strategy_summary: str


class OrchestratorState(TypedDict):
    fragments: list[dict[str, Any]]
    planner_form: NotRequired[dict[str, Any]]
    fragment_plans: NotRequired[list[dict[str, Any]]]
    plan_summary: NotRequired[str]
    query: NotRequired[str]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]
    current_date: NotRequired[str]
    current_year: NotRequired[int]
    latest_db_filing_date: NotRequired[str | None]
    execution_waves: NotRequired[list[dict[str, Any]]]
    strategy_summary: NotRequired[str]
