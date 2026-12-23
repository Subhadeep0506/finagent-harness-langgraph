import json
import logging
from typing import Any

from langchain_core.exceptions import OutputParserException
from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from pydantic import ValidationError

from src.config.prompts.orchestrator import SYSTEM_PROMPT
from src.config.settings import settings
from src.core.agents.orchestrator.schema import (
    ActionType,
    OrchestratorInput,
    OrchestratorOutput,
    OrchestratorOutputState,
    OrchestratorState,
)
from src.lib.llm import ModelRouter
from src.lib.temporal import format_temporal_header, get_latest_db_filing_date

logger = logging.getLogger(__name__)


def _format_orchestrator_input(
    state: OrchestratorState,
    *,
    latest_db_filing: str | None = None,
) -> str:
    parts: list[str] = [format_temporal_header(state, latest_db_filing_date=latest_db_filing)]
    if state.get("query"):
        parts.append(f"User query:\n{state['query']}")
    fragments = state.get("fragments") or []
    parts.append(f"Fragments:\n{json.dumps(fragments, default=str)}")
    fragment_plans = state.get("fragment_plans") or []
    if fragment_plans:
        parts.append(f"Planner decisions:\n{json.dumps(fragment_plans, default=str)}")
    if state.get("plan_summary"):
        parts.append(f"Plan summary:\n{state['plan_summary']}")
    if state.get("history"):
        parts.append(f"Recent conversation history:\n{json.dumps(state['history'][-6:], default=str)}")
    active_context = state.get("active_context")
    if active_context:
        parts.append(f"Active context:\n{json.dumps(active_context, default=str)}")
    return "\n\n".join(parts)


def _enforce_capability_invariants(
    result: OrchestratorOutput,
    waves: list[dict[str, Any]],
    state: OrchestratorState,
) -> list[dict[str, Any]]:
    updated = [dict(w, tasks=list(w.get("tasks") or [])) for w in waves]
    base_query = str(state.get("query") or "").strip()

    if result.requires_live_web:
        has_web = any(
            t.get("action") == ActionType.WEB_SEARCH.value
            for w in updated
            for t in w["tasks"]
        )
        if not has_web:
            ctx = state.get("active_context") or {}
            company_names = [
                str(c.get("name") or "").strip()
                for c in (ctx.get("companies") or [])
                if isinstance(c, dict) and c.get("name")
            ]
            search_q = (
                f"{' '.join(company_names)} {base_query}".strip()
                if company_names and all(n.lower() not in base_query.lower() for n in company_names)
                else base_query
            )
            web_task = {
                "fragment_id": "web_live",
                "query": search_q,
                "action": ActionType.WEB_SEARCH.value,
                "tools": ["web_search_tool"],
                "priority": 1,
                "depends_on": [],
                "instructions": "Search live web sources and scrape top results for up-to-date information.",
                "rationale": "Plan flagged requires_live_web=true without a web_search task.",
                "scrape": True,
            }
            if updated:
                updated[0]["tasks"].append(web_task)
            else:
                updated.append({"wave": 1, "tasks": [web_task]})

    if result.requires_computation:
        has_python = any(
            t.get("action") == ActionType.PYTHON_MATH.value
            for w in updated
            for t in w["tasks"]
        )
        if not has_python:
            upstream_ids = [
                str(t.get("fragment_id"))
                for w in updated
                for t in w["tasks"]
                if t.get("fragment_id")
                and t.get("action") in (
                    ActionType.SQL_QUERY.value,
                    ActionType.RAG_SEARCH.value,
                    ActionType.WEB_SEARCH.value,
                    ActionType.USE_CACHE.value,
                )
            ]
            next_wave = (max((int(w.get("wave", 1)) for w in updated), default=0) + 1) if upstream_ids else 1
            py_task = {
                "fragment_id": "py_compute",
                "query": base_query,
                "action": ActionType.PYTHON_MATH.value,
                "tools": ["code_execute_tool"],
                "priority": 2 if upstream_ids else 1,
                "depends_on": upstream_ids,
                "instructions": "Run Python in the sandbox using /tmp/upstream.json to compute exact derived values.",
                "rationale": "Plan flagged requires_computation=true without a python_math task.",
                "scrape": False,
            }
            if not upstream_ids and updated:
                updated[0]["tasks"].append(py_task)
            else:
                updated.append({"wave": next_wave, "tasks": [py_task]})

    return updated


async def orchestrator_node(state: OrchestratorState) -> OrchestratorOutputState:
    writer = get_stream_writer()
    writer({"node": "orchestrator", "status": "started"})

    fragments = state.get("fragments") or []
    if not fragments:
        writer({"node": "orchestrator", "status": "completed", "wave_count": 0})
        return {"execution_waves": [], "strategy_summary": "No fragments to execute."}

    latest_db_filing = state.get("latest_db_filing_date") or await get_latest_db_filing_date()
    messages = [
        SystemMessage(content=SYSTEM_PROMPT),
        HumanMessage(content=_format_orchestrator_input(state, latest_db_filing=latest_db_filing)),
    ]

    result: OrchestratorOutput | None = None
    last_exc: Exception | None = None
    for attempt in range(2):
        use_thinking = attempt == 0
        llm = ModelRouter().call(
            model_name=settings.default_model,
            temperature=0.0,
            max_tokens=8192,
            thinking=use_thinking,
            thinking_complexity="low" if use_thinking else None,
        )
        structured_llm = llm.with_structured_output(OrchestratorOutput)
        try:
            result = await structured_llm.ainvoke(messages)
            break
        except (OutputParserException, ValidationError) as exc:
            last_exc = exc
            logger.warning(
                "Orchestrator parse error on attempt %d (thinking=%s): %s",
                attempt + 1,
                use_thinking,
                exc,
            )

    if result is None:
        assert last_exc is not None
        raise last_exc

    waves: list[dict[str, Any]] = [
        wave.model_dump(mode="json")
        for wave in sorted(result.execution_waves, key=lambda w: w.wave)
    ]
    waves = _enforce_capability_invariants(result, waves, state)

    writer({
        "node": "orchestrator",
        "status": "completed",
        "wave_count": len(waves),
        "requires_computation": result.requires_computation,
        "requires_live_web": result.requires_live_web,
        "strategy_summary": result.strategy_summary,
    })
    return {
        "execution_waves": waves,
        "strategy_summary": result.strategy_summary,
    }


def build_orchestrator_graph() -> CompiledStateGraph:
    graph = StateGraph(
        OrchestratorState,
        input_schema=OrchestratorInput,
        output_schema=OrchestratorOutputState,
    )
    graph.add_node("orchestrator", orchestrator_node)
    graph.add_edge(START, "orchestrator")
    graph.add_edge("orchestrator", END)
    return graph.compile()


orchestrator_graph = build_orchestrator_graph()


async def orchestrator_node_wrapper(state: OrchestratorInput) -> OrchestratorOutputState:
    return await orchestrator_graph.ainvoke(state)
