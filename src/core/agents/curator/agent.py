import json
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph

from src.config.prompts.curator import SYSTEM_PROMPT
from src.config.settings import settings
from src.core.agents.curator.schema import (
    CuratorInput,
    CuratorOutput,
    CuratorOutputState,
    CuratorState,
)
from src.lib.llm import ModelRouter
from src.lib.temporal import format_temporal_header


def _has_empty_sql_only(execution_results: list[dict[str, Any]]) -> bool:
    sql_results = [
        r for r in execution_results
        if r.get("action") in ("sql_query", "rag_search")
    ]
    if not sql_results:
        return False
    all_sql_empty = all(
        (
            isinstance(r.get("output"), dict)
            and (r["output"].get("row_count", 0) == 0 or not r["output"].get("rows"))
        )
        or r.get("status") == "error"
        for r in sql_results
    )
    if not all_sql_empty:
        return False
    has_other_data = any(
        r.get("action") in ("web_search", "use_cache", "python_math")
        and r.get("status") in ("success", "cached")
        and r.get("output") is not None
        for r in execution_results
    )
    return not has_other_data


def _enforce_grounding_guard(
    citations: list[dict[str, Any]],
    chart_payload: dict[str, Any] | None,
    execution_results: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    if not _has_empty_sql_only(execution_results):
        return citations, chart_payload
    filtered_citations = [
        c for c in citations
        if str(c.get("source") or "").lower() != "sec_edgar"
    ]
    return filtered_citations, None


def _format_curator_input(state: CuratorState) -> str:
    parts: list[str] = [format_temporal_header(state), f"User query:\n{state['query']}"]
    if state.get("fragments"):
        parts.append(f"Fragments:\n{json.dumps(state['fragments'], default=str)}")
    parts.append(f"Execution results:\n{json.dumps(state.get('execution_results') or [], default=str)}")
    if state.get("history"):
        parts.append(f"Recent conversation history:\n{json.dumps(state['history'][-6:], default=str)}")
    if state.get("active_context"):
        parts.append(f"Active context:\n{json.dumps(state['active_context'], default=str)}")
    return "\n\n".join(parts)


async def curator_node(state: CuratorState) -> CuratorOutputState:
    writer = get_stream_writer()
    writer({"node": "curator", "status": "started"})

    llm = ModelRouter().call(
        model_name=settings.default_model,
        temperature=0.0,
        max_tokens=2048,
        thinking=False,
    )
    structured_llm = llm.with_structured_output(CuratorOutput)

    result: CuratorOutput = await structured_llm.ainvoke(
        [
            SystemMessage(content=SYSTEM_PROMPT),
            HumanMessage(content=_format_curator_input(state)),
        ]
    )

    citations = [c.model_dump(mode="json") for c in result.citations]
    chart_payload = result.chart_payload.model_dump(mode="json") if result.chart_payload else None
    citations, chart_payload = _enforce_grounding_guard(
        citations,
        chart_payload,
        state.get("execution_results") or [],
    )
    merged_context: dict[str, Any] = dict(state.get("active_context") or {})
    merged_context.update(result.active_context_updates or {})

    writer({
        "node": "curator",
        "status": "completed",
        "citation_count": len(citations),
        "cacheable_fragment_ids": result.cacheable_fragment_ids,
    })
    return {
        "answer": result.answer,
        "citations": citations,
        "chart_payload": chart_payload,
        "follow_up_suggestions": result.follow_up_suggestions,
        "cacheable_fragment_ids": result.cacheable_fragment_ids,
        "active_context": merged_context,
    }


def build_curator_graph() -> CompiledStateGraph:
    graph = StateGraph(
        CuratorState,
        input_schema=CuratorInput,
        output_schema=CuratorOutputState,
    )
    graph.add_node("curator", curator_node)
    graph.add_edge(START, "curator")
    graph.add_edge("curator", END)
    return graph.compile()


curator_graph = build_curator_graph()


async def curator_node_wrapper(state: CuratorInput) -> CuratorOutputState:
    return await curator_graph.ainvoke(state)
