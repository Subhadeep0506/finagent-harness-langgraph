import json
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.types import Send

from src.config.prompts.labeler import SYSTEM_PROMPT
from src.config.settings import settings
from src.core.agents.labeler.schema import (
    FragmentWorkerState,
    LabelResult,
    LabeledFragment,
    LabelerInput,
    LabelerOutputState,
    LabelerState,
)
from src.lib.llm import ModelRouter


def _format_worker_input(state: FragmentWorkerState) -> str:
    frag = state["fragment"]
    parts: list[str] = [
        f"Target fragment to classify:\n{json.dumps(frag, default=str)}",
    ]
    if state.get("query"):
        parts.append(f"Full user query:\n{state['query']}")
    if state.get("history"):
        parts.append(f"Recent conversation history:\n{json.dumps(state['history'][-6:], default=str)}")
    if state.get("active_context"):
        parts.append(f"Active context:\n{json.dumps(state['active_context'], default=str)}")
    return "\n\n".join(parts)


def fan_out_fragments(state: LabelerState) -> list[Send] | str:
    fragments = state.get("fragments") or []
    if not fragments:
        return "aggregate_labels"
    return [
        Send(
            "classify_fragment",
            {
                "fragment": frag,
                "index": idx,
                "query": state.get("query", ""),
                "history": state.get("history") or [],
                "active_context": state.get("active_context") or {},
            },
        )
        for idx, frag in enumerate(fragments)
    ]


async def classify_fragment_node(state: FragmentWorkerState) -> dict[str, list[dict[str, Any]]]:
    writer = get_stream_writer()
    frag = state["fragment"]
    frag_id = frag.get("fragment_id", f"f{state['index'] + 1}")
    writer({"node": "labeler", "status": "classifying", "fragment_id": frag_id})

    llm = ModelRouter().call(
        model_name=settings.default_model,
        temperature=0.0,
        max_tokens=512,
        thinking=False,
    )
    structured_llm = llm.with_structured_output(LabelResult)

    result: LabelResult = await structured_llm.ainvoke(
        [
            SystemMessage(content=SYSTEM_PROMPT),
            HumanMessage(content=_format_worker_input(state)),
        ]
    )

    labeled = LabeledFragment(
        fragment_id=frag_id,
        query=frag["query"],
        priority=frag.get("priority", 1),
        depends_on=frag.get("depends_on", []),
        label=result.label,
        confidence=result.confidence,
        reason=result.reason,
    ).model_dump(mode="json")

    labeled["_index"] = state["index"]
    writer({
        "node": "labeler",
        "status": "classified",
        "fragment_id": frag_id,
        "label": result.label.value,
    })
    return {"labeled_fragments": [labeled]}


def aggregate_labels_node(state: LabelerState) -> LabelerOutputState:
    writer = get_stream_writer()
    items = sorted(state.get("labeled_fragments") or [], key=lambda x: x.get("_index", 0))
    cleaned: list[dict[str, Any]] = []
    for item in items:
        entry = {k: v for k, v in item.items() if k != "_index"}
        cleaned.append(entry)

    writer({"node": "labeler", "status": "completed", "fragments": cleaned})
    return {"fragments": cleaned}


def build_labeler_graph() -> CompiledStateGraph:
    graph = StateGraph(
        LabelerState,
        input_schema=LabelerInput,
        output_schema=LabelerOutputState,
    )
    graph.add_node("classify_fragment", classify_fragment_node)
    graph.add_node("aggregate_labels", aggregate_labels_node)
    graph.add_conditional_edges(
        START,
        fan_out_fragments,
        ["classify_fragment", "aggregate_labels"],
    )
    graph.add_edge("classify_fragment", "aggregate_labels")
    graph.add_edge("aggregate_labels", END)
    return graph.compile()


labeler_graph = build_labeler_graph()


async def labeler_node(state: LabelerInput) -> LabelerOutputState:
    return await labeler_graph.ainvoke(state)
