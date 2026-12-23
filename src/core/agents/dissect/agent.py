import json
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph

from src.config.prompts.dissect import SYSTEM_PROMPT
from src.config.settings import settings
from src.core.agents.dissect.schema import (
    DissectInput,
    DissectOutput,
    DissectOutputState,
    DissectState,
)
from src.lib.llm import ModelRouter
from src.lib.temporal import format_temporal_header


def _format_dissect_input(state: DissectState) -> str:
    parts: list[str] = [format_temporal_header(state), f"User query:\n{state['query']}"]
    history = state.get("history")
    if history:
        recent = history[-6:]
        parts.append(f"Recent conversation history:\n{json.dumps(recent, default=str)}")
    active_context = state.get("active_context")
    if active_context:
        parts.append(f"Active context:\n{json.dumps(active_context, default=str)}")
    return "\n\n".join(parts)


async def dissect_node(state: DissectState) -> DissectOutputState:
    writer = get_stream_writer()
    writer({"node": "dissect", "status": "started"})

    llm = ModelRouter().call(
        model_name=settings.default_model,
        temperature=0.0,
        max_tokens=2048,
        thinking=False,
    )
    structured_llm = llm.with_structured_output(DissectOutput)

    result: DissectOutput = await structured_llm.ainvoke(
        [
            SystemMessage(content=SYSTEM_PROMPT),
            HumanMessage(content=_format_dissect_input(state)),
        ]
    )

    sorted_fragments: list[dict[str, Any]] = [
        frag.model_dump()
        for _, frag in sorted(
            enumerate(result.fragments),
            key=lambda item: (item[1].priority, item[0]),
        )
    ]

    writer({"node": "dissect", "status": "completed", "fragments": sorted_fragments})
    return {"fragments": sorted_fragments}


def build_dissect_graph() -> CompiledStateGraph:
    graph = StateGraph(
        DissectState,
        input_schema=DissectInput,
        output_schema=DissectOutputState,
    )
    graph.add_node("dissect", dissect_node)
    graph.add_edge(START, "dissect")
    graph.add_edge("dissect", END)
    return graph.compile()


dissect_graph = build_dissect_graph()
