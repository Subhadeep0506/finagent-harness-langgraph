import operator
from enum import Enum
from typing import Annotated, Any, NotRequired, TypedDict

from pydantic import BaseModel, Field


class FragmentLabel(str, Enum):
    FRESH = "fresh"
    FOLLOW_UP = "follow_up"
    REMEMBER = "remember"
    UNCLEAR = "unclear"


class LabelResult(BaseModel):
    label: FragmentLabel
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    reason: str = Field(..., min_length=1)


class LabeledFragment(BaseModel):
    fragment_id: str
    query: str
    priority: int = Field(..., ge=1)
    depends_on: list[str] = Field(default_factory=list)
    label: FragmentLabel
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    reason: str = ""


class LabelerInput(TypedDict):
    fragments: list[dict[str, Any]]
    query: NotRequired[str]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]


class LabelerOutputState(TypedDict):
    fragments: list[dict[str, Any]]


class LabelerState(TypedDict):
    fragments: list[dict[str, Any]]
    query: NotRequired[str]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]
    labeled_fragments: Annotated[list[dict[str, Any]], operator.add]


class FragmentWorkerState(TypedDict):
    fragment: dict[str, Any]
    index: int
    query: str
    history: list[dict[str, Any]]
    active_context: dict[str, Any]
