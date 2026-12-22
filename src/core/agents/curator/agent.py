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


def _format_curator_input(state: CuratorState) -> str:
    parts: list[str] = [f"User query:\n{state['query']}"]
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
        "chart_payload": result.chart_payload.model_dump(mode="json") if result.chart_payload else None,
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
