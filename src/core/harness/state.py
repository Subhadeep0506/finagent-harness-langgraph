import operator
from enum import Enum
from typing import Annotated, Any, NotRequired, TypedDict


class InterruptStage(str, Enum):
    BEFORE_PLANNER = "before_planner"
    AFTER_PLANNER = "after_planner"
    BEFORE_EXECUTOR = "before_executor"


class HarnessInput(TypedDict):
    query: str
    user_id: NotRequired[str]
    scope_id: NotRequired[str]
    active_context: NotRequired[dict[str, Any]]
    require_plan_approval: NotRequired[bool]
    require_execution_approval: NotRequired[bool]


class HarnessOutput(TypedDict):
    answer: str
    citations: list[dict[str, Any]]
    chart_payload: dict[str, Any] | None
    follow_up_suggestions: list[str]
    active_context: dict[str, Any]
    history: list[dict[str, Any]]
    execution_results: list[dict[str, Any]]
    aborted: bool


class HarnessState(TypedDict):
    query: str
    history: Annotated[list[dict[str, Any]], operator.add]
    active_context: dict[str, Any]
    user_id: NotRequired[str]
    scope_id: NotRequired[str]
    current_date: NotRequired[str]
    current_year: NotRequired[int]
    latest_db_filing_date: NotRequired[str | None]
    require_plan_approval: NotRequired[bool]
    require_execution_approval: NotRequired[bool]

    fragments: NotRequired[list[dict[str, Any]]]
    planner_form: NotRequired[dict[str, Any]]
    fragment_plans: NotRequired[list[dict[str, Any]]]
    plan_summary: NotRequired[str]
    execution_waves: NotRequired[list[dict[str, Any]]]
    strategy_summary: NotRequired[str]
    execution_results: NotRequired[list[dict[str, Any]]]

    answer: NotRequired[str]
    citations: NotRequired[list[dict[str, Any]]]
    chart_payload: NotRequired[dict[str, Any] | None]
    follow_up_suggestions: NotRequired[list[str]]
    cacheable_fragment_ids: NotRequired[list[str]]

    clarifications: NotRequired[list[dict[str, Any]]]
    approvals: NotRequired[list[dict[str, Any]]]
    aborted: NotRequired[bool]
