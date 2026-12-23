from enum import Enum
from typing import Any, NotRequired, TypedDict

from pydantic import BaseModel, Field

from src.core.agents.orchestrator.schema import ActionType


class ExecutionMode(str, Enum):
    PARALLEL = "parallel"
    SYNC = "sync"


class ContextSpec(BaseModel):
    include_history: bool = False
    max_history_turns: int = Field(default=0, ge=0, le=10)
    include_active_context: bool = True
    include_cache_hits: bool = False
    upstream_ids: list[str] = Field(default_factory=list)


class PlannedTask(BaseModel):
    task_id: str
    fragment_id: str
    query: str
    action: ActionType
    tools: list[str] = Field(default_factory=list)
    mode: ExecutionMode = ExecutionMode.PARALLEL
    priority: int = Field(default=1, ge=1)
    depends_on: list[str] = Field(default_factory=list)
    context: ContextSpec = Field(default_factory=ContextSpec)
    instructions: str = ""
    rationale: str = ""
    scrape: bool = False


class PlannerForm(BaseModel):
    requires_computation: bool = False
    requires_live_web: bool = False
    tasks: list[PlannedTask] = Field(default_factory=list)
    run_curator: bool = True
    run_cache_write: bool = True


class FragmentPlan(BaseModel):
    fragment_id: str
    use_cache: bool
    reason: str = ""


class PlannerOutput(BaseModel):
    form: PlannerForm


class PlannerInput(TypedDict):
    fragments: list[dict[str, Any]]
    query: NotRequired[str]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]
    current_date: NotRequired[str]
    current_year: NotRequired[int]
    latest_db_filing_date: NotRequired[str | None]


class PlannerOutputState(TypedDict):
    planner_form: dict[str, Any]
    fragment_plans: list[dict[str, Any]]
    plan_summary: str


class PlannerState(TypedDict):
    fragments: list[dict[str, Any]]
    query: NotRequired[str]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]
    current_date: NotRequired[str]
    current_year: NotRequired[int]
    latest_db_filing_date: NotRequired[str | None]
    planner_form: NotRequired[dict[str, Any]]
    fragment_plans: NotRequired[list[dict[str, Any]]]
    plan_summary: NotRequired[str]