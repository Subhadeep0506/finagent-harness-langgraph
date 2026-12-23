import json
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph

from src.config.prompts.planner import SYSTEM_PROMPT
from src.config.settings import settings
from src.core.agents.planner.schema import (
    PlannerInput,
    PlannerOutput,
    PlannerOutputState,
    PlannerState,
)
from src.lib.llm import ModelRouter
from src.lib.temporal import format_temporal_header


def _format_planner_input(state: PlannerState) -> str:
    parts: list[str] = [format_temporal_header(state), f"User query:\n{state['query']}"]
    fragments = state.get("fragments") or []
    if fragments:
        parts.append(f"Labeled fragments with cache results:\n{json.dumps(fragments, default=str)}")
    history = state.get("history")
    if history:
        recent = history[-6:]
        parts.append(f"Recent conversation history:\n{json.dumps(recent, default=str)}")
    active_context = state.get("active_context")
    if active_context:
        parts.append(f"Active context:\n{json.dumps(active_context, default=str)}")
    return "\n\n".join(parts)


async def planner_node(state: PlannerState) -> PlannerOutputState:
    writer = get_stream_writer()
    writer({"node": "planner", "status": "started"})

    llm = ModelRouter().call(
        model_name=settings.default_model,
        temperature=0.0,
        max_tokens=2048,
        thinking=False,
    )
    structured_llm = llm.with_structured_output(PlannerOutput)

    result: PlannerOutput = await structured_llm.ainvoke(
        [
            SystemMessage(content=SYSTEM_PROMPT),
            HumanMessage(content=_format_planner_input(state)),
        ]
    )

    fragment_plans = [fp.model_dump(mode="json") for fp in result.fragment_plans]

    writer({
        "node": "planner",
        "status": "completed",
        "fragment_plans": fragment_plans,
        "plan_summary": result.plan_summary,
    })
    return {"fragment_plans": fragment_plans, "plan_summary": result.plan_summary}


def build_planner_graph() -> CompiledStateGraph:
    graph = StateGraph(
        PlannerState,
        input_schema=PlannerInput,
        output_schema=PlannerOutputState,
    )
    graph.add_node("planner", planner_node)
    graph.add_edge(START, "planner")
    graph.add_edge("planner", END)
    return graph.compile()


planner_graph = build_planner_graph()


async def planner_node_wrapper(state: PlannerInput) -> PlannerOutputState:
    return await planner_graph.ainvoke(state)