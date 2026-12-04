import operator
from enum import Enum
from typing import Annotated, Any, NotRequired, TypedDict

from pydantic import BaseModel, Field


class CacheMatchResult(BaseModel):
    fragment_id: str
    cache_hits: list[dict[str, Any]] = Field(default_factory=list)
    has_cache_response: bool = False


class CacheMatcherInput(TypedDict):
    fragments: list[dict[str, Any]]
    query: NotRequired[str]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]


class CacheMatcherOutputState(TypedDict):
    fragments: list[dict[str, Any]]


class CacheMatcherState(TypedDict):
    fragments: list[dict[str, Any]]
    query: NotRequired[str]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]
    matched_fragments: Annotated[list[dict[str, Any]], operator.add]


class CacheWorkerState(TypedDict):
    fragment: dict[str, Any]
    index: int
    query: str
    history: list[dict[str, Any]]
    active_context: dict[str, Any]
    