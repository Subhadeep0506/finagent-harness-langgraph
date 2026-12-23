import json
import logging
from typing import Any

from langchain_core.exceptions import OutputParserException
from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from pydantic import ValidationError

from src.config.prompts.planner import SYSTEM_PROMPT
from src.config.settings import settings
from src.core.agents.orchestrator.schema import ActionType
from src.core.agents.planner.schema import (
    FragmentPlan,
    PlannerForm,
    PlannerInput,
    PlannerOutput,
    PlannerOutputState,
    PlannerState,
)
from src.lib.llm import ModelRouter
from src.lib.temporal import format_temporal_header

logger = logging.getLogger(__name__)


def _format_planner_input(state: PlannerState) -> str:
    parts: list[str] = [format_temporal_header(state)]
    if state.get("query"):
        parts.append(f"User query:\n{state['query']}")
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


def derive_fragment_plans(form: PlannerForm, fragments: list[dict[str, Any]]) -> list[dict[str, Any]]:
    tasks_by_frag: dict[str, list[Any]] = {}
    for task in form.tasks:
        tasks_by_frag.setdefault(task.fragment_id, []).append(task)

    plans: list[dict[str, Any]] = []
    seen: set[str] = set()
    for frag in fragments:
        fid = str(frag.get("fragment_id") or "")
        if not fid or fid in seen:
            continue
        seen.add(fid)
        matching = tasks_by_frag.get(fid) or []
        use_cache = bool(matching) and all(t.action == ActionType.USE_CACHE for t in matching)
        reason = matching[0].rationale if matching and matching[0].rationale else (
            "Resolved from cache." if use_cache else ", ".join(t.action.value for t in matching) or "No task planned."
        )
        plans.append(FragmentPlan(fragment_id=fid, use_cache=use_cache, reason=reason).model_dump(mode="json"))

    for fid, matching in tasks_by_frag.items():
        if fid in seen:
            continue
        use_cache = all(t.action == ActionType.USE_CACHE for t in matching)
        reason = matching[0].rationale or ", ".join(t.action.value for t in matching)
        plans.append(FragmentPlan(fragment_id=fid, use_cache=use_cache, reason=reason).model_dump(mode="json"))
    return plans


def build_plan_summary(form: PlannerForm) -> str:
    if not form.tasks:
        return f"0 tasks | curator={'on' if form.run_curator else 'off'}, cache_write={'on' if form.run_cache_write else 'off'}"
    labels = [f"{t.action.value}({t.fragment_id})" for t in form.tasks]
    flags = f"curator={'on' if form.run_curator else 'off'}, cache_write={'on' if form.run_cache_write else 'off'}"
    return f"{len(form.tasks)} tasks: {' | '.join(labels)} | {flags}"


async def planner_node(state: PlannerState) -> PlannerOutputState:
    writer = get_stream_writer()
    writer({"node": "planner", "status": "started"})

    fragments = state.get("fragments") or []
    if not fragments:
        empty_form = PlannerForm(run_curator=False, run_cache_write=False)
        summary = build_plan_summary(empty_form)
        form_dict = empty_form.model_dump(mode="json")
        writer({
            "node": "planner",
            "status": "completed",
            "planner_form": form_dict,
            "fragment_plans": [],
            "plan_summary": summary,
        })
        return {"planner_form": form_dict, "fragment_plans": [], "plan_summary": summary}

    messages = [
        SystemMessage(content=SYSTEM_PROMPT),
        HumanMessage(content=_format_planner_input(state)),
    ]

    result: PlannerOutput | None = None
    last_exc: Exception | None = None
    for attempt in range(2):
        use_thinking = attempt == 0
        llm = ModelRouter().call(
            model_name=settings.default_model,
            temperature=0.0,
            max_tokens=4096,
            thinking=use_thinking,
            thinking_complexity="low" if use_thinking else None,
        )
        structured_llm = llm.with_structured_output(PlannerOutput)
        try:
            result = await structured_llm.ainvoke(messages)
            break
        except (OutputParserException, ValidationError) as exc:
            last_exc = exc
            logger.warning(
                "Planner parse error on attempt %d (thinking=%s): %s",
                attempt + 1,
                use_thinking,
                exc,
            )

    if result is None:
        assert last_exc is not None
        raise last_exc

    form = result.form
    form_dict = form.model_dump(mode="json")
    fragment_plans = derive_fragment_plans(form, fragments)
    plan_summary = build_plan_summary(form)

    writer({
        "node": "planner",
        "status": "completed",
        "planner_form": form_dict,
        "fragment_plans": fragment_plans,
        "plan_summary": plan_summary,
    })
    return {
        "planner_form": form_dict,
        "fragment_plans": fragment_plans,
        "plan_summary": plan_summary,
    }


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
