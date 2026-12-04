from typing import Any, NotRequired, TypedDict

from pydantic import BaseModel, Field


class FragmentPlan(BaseModel):
    fragment_id: str
    use_cache: bool
    reason: str = ""


class PlannerOutput(BaseModel):
    fragment_plans: list[FragmentPlan]
    plan_summary: str = ""


class PlannerInput(TypedDict):
    fragments: list[dict[str, Any]]
    query: NotRequired[str]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]


class PlannerOutputState(TypedDict):
    fragment_plans: list[dict[str, Any]]
    plan_summary: str


class PlannerState(TypedDict):
    fragments: list[dict[str, Any]]
    query: NotRequired[str]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]
    fragment_plans: NotRequired[list[dict[str, Any]]]
    plan_summary: NotRequired[str]