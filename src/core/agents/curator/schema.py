from typing import Any, NotRequired, TypedDict

from pydantic import BaseModel, Field


class Citation(BaseModel):
    id: int = Field(..., ge=1)
    fragment_id: str = ""
    source: str = ""
    adsh: str | None = None
    tag: str | None = None
    snippet: str = ""


class ChartSeries(BaseModel):
    key: str
    label: str


class ChartTable(BaseModel):
    columns: list[str] = Field(default_factory=list)
    rows: list[list[str | float | int]] = Field(default_factory=list)


class ChartPayload(BaseModel):
    title: str = ""
    chart_type: str = "bar"  # "bar" | "line"
    x_key: str = "period"
    unit: str = ""
    series: list[ChartSeries] = Field(default_factory=list)
    data: list[dict[str, Any]] = Field(default_factory=list)
    table: ChartTable | None = None


class CuratorOutput(BaseModel):
    answer: str
    citations: list[Citation] = Field(default_factory=list)
    chart_payload: ChartPayload | None = None
    follow_up_suggestions: list[str] = Field(default_factory=list)
    cacheable_fragment_ids: list[str] = Field(default_factory=list)
    active_context_updates: dict[str, Any] = Field(default_factory=dict)


class CuratorInput(TypedDict):
    query: str
    execution_results: list[dict[str, Any]]
    fragments: NotRequired[list[dict[str, Any]]]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]


class CuratorOutputState(TypedDict):
    answer: str
    citations: list[dict[str, Any]]
    chart_payload: dict[str, Any] | None
    follow_up_suggestions: list[str]
    cacheable_fragment_ids: list[str]
    active_context: dict[str, Any]


class CuratorState(TypedDict):
    query: str
    execution_results: list[dict[str, Any]]
    fragments: NotRequired[list[dict[str, Any]]]
    history: NotRequired[list[dict[str, Any]]]
    active_context: NotRequired[dict[str, Any]]
    answer: NotRequired[str]
    citations: NotRequired[list[dict[str, Any]]]
    chart_payload: NotRequired[dict[str, Any] | None]
    follow_up_suggestions: NotRequired[list[str]]
    cacheable_fragment_ids: NotRequired[list[str]]
