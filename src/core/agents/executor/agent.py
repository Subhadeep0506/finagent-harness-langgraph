import json
import time
from collections.abc import Awaitable, Callable
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.store.base import BaseStore
from langgraph.types import Send

from src.config.prompts.executor import SYSTEM_PROMPT
from src.config.settings import settings
from src.core.agents.executor.schema import (
    ExecutionStatus,
    ExecutorInput,
    ExecutorLLMOutput,
    ExecutorOutputState,
    ExecutorState,
    ExecutorWorkerState,
    TaskExecutionResult,
)
from src.core.agents.orchestrator.schema import ActionType
from src.lib.llm import ModelRouter
from src.lib.storage.memory import MemoryNamespace, aput_memory
from src.lib.temporal import format_temporal_header

ToolHandler = Callable[[dict[str, Any], list[dict[str, Any]], dict[str, Any]], Awaitable[dict[str, Any]]]


def _find_fragment(fragments: list[dict[str, Any]], fragment_id: str) -> dict[str, Any]:
    for frag in fragments:
        if frag.get("fragment_id") == fragment_id:
            return frag
    return {}


def _format_worker_input(state: ExecutorWorkerState) -> str:
    parts: list[str] = [format_temporal_header(state), f"Task:\n{json.dumps(state['task'], default=str)}"]
    if state.get("upstream_results"):
        parts.append(f"Upstream dependency results:\n{json.dumps(state['upstream_results'], default=str)}")
    if state.get("active_context"):
        parts.append(f"Active context:\n{json.dumps(state['active_context'], default=str)}")
    if state.get("history"):
        parts.append(f"Recent conversation history:\n{json.dumps(state['history'][-6:], default=str)}")
    return "\n\n".join(parts)


def dispatch_wave(state: ExecutorState) -> list[Send] | str:
    waves = state.get("execution_waves") or []
    wave_idx = state.get("current_wave_index", 0)
    if wave_idx >= len(waves):
        return "finalize_execution"

    wave_obj = waves[wave_idx]
    tasks = wave_obj.get("tasks") or []
    if not tasks:
        return "advance_wave"

    fragments = state.get("fragments") or []
    prior_results = [
        {k: v for k, v in r.items() if k not in ("_wave", "_index")}
        for r in (state.get("raw_results") or [])
    ]
    prior_by_id = {r.get("fragment_id"): r for r in prior_results}

    sends: list[Send] = []
    for idx, task in enumerate(tasks):
        dep_ids = task.get("depends_on") or []
        upstream = [prior_by_id[d] for d in dep_ids if d in prior_by_id]
        sends.append(
            Send(
                "run_task",
                {
                    "task": task,
                    "wave": wave_obj.get("wave", wave_idx + 1),
                    "index": idx,
                    "fragment": _find_fragment(fragments, task.get("fragment_id", "")),
                    "upstream_results": upstream,
                    "query": state.get("query", ""),
                    "history": state.get("history") or [],
                    "active_context": state.get("active_context") or {},
                    "current_date": state.get("current_date"),
                    "current_year": state.get("current_year"),
                    "latest_db_filing_date": state.get("latest_db_filing_date"),
                },
            )
        )
    return sends


def advance_wave_node(state: ExecutorState) -> dict[str, int]:
    return {"current_wave_index": state.get("current_wave_index", 0) + 1}


def finalize_execution_node(state: ExecutorState) -> ExecutorOutputState:
    writer = get_stream_writer()
    raw = sorted(
        state.get("raw_results") or [],
        key=lambda x: (x.get("_wave", 0), x.get("_index", 0)),
    )
    cleaned = [{k: v for k, v in item.items() if k not in ("_wave", "_index")} for item in raw]
    writer({"node": "executor", "status": "completed", "result_count": len(cleaned)})
    return {"execution_results": cleaned}


def _make_run_task_node(tool_registry: dict[str, ToolHandler]):
    async def run_task_node(
        state: ExecutorWorkerState,
        *,
        store: BaseStore | None = None,
    ) -> dict[str, list[dict[str, Any]]]:
        writer = get_stream_writer()
        started = time.perf_counter()
        task = state["task"]
        frag_id = task.get("fragment_id", "")
        action = task.get("action", "")
        writer({"node": "executor", "status": "running", "fragment_id": frag_id, "action": action, "wave": state["wave"]})

        try:
            result = await _execute_task(state, tool_registry, store, started)
        except Exception as exc:
            latency_ms = int((time.perf_counter() - started) * 1000)
            result = TaskExecutionResult(
                fragment_id=frag_id,
                action=action,
                status=ExecutionStatus.ERROR,
                error=str(exc),
                summary=f"Task failed: {exc}",
                latency_ms=latency_ms,
            )

        payload = result.model_dump(mode="json")
        payload["_wave"] = state["wave"]
        payload["_index"] = state["index"]
        writer({
            "node": "executor",
            "status": "task_completed",
            "fragment_id": frag_id,
            "result_status": result.status.value,
        })
        return {"raw_results": [payload]}

    return run_task_node


async def _execute_task(
    state: ExecutorWorkerState,
    tool_registry: dict[str, ToolHandler],
    store: BaseStore | None,
    started: float,
) -> TaskExecutionResult:
    task = state["task"]
    frag_id = task.get("fragment_id", "")
    action = task.get("action", "")

    if action == ActionType.USE_CACHE.value:
        hits = state["fragment"].get("cache_hits") or []
        top_hit = hits[0] if hits else None
        latency_ms = int((time.perf_counter() - started) * 1000)
        if top_hit is not None:
            return TaskExecutionResult(
                fragment_id=frag_id,
                action=action,
                status=ExecutionStatus.CACHED,
                output=top_hit.get("result"),
                summary=f"Resolved from semantic cache (match: {top_hit.get('query', '')}).",
                citations=[{"source": "cache", "cache_id": top_hit.get("id")}],
                latency_ms=latency_ms,
            )

    if action == ActionType.ASK_CLARIFICATION.value:
        latency_ms = int((time.perf_counter() - started) * 1000)
        return TaskExecutionResult(
            fragment_id=frag_id,
            action=action,
            status=ExecutionStatus.NEEDS_CLARIFICATION,
            summary=f"Could you clarify: {task.get('query', '')}",
            latency_ms=latency_ms,
        )

    if action == ActionType.MEMORY_WRITE.value:
        user_id = str((state.get("active_context") or {}).get("user_id", "default"))
        value = {"query": task.get("query", ""), "fragment_id": frag_id}
        if store is not None:
            await aput_memory(store, user_id, frag_id or "note", value, MemoryNamespace.PREFERENCES)
            summary = "Saved preference to user memory."
            status = ExecutionStatus.SUCCESS
        else:
            summary = "No store attached; memory write queued."
            status = ExecutionStatus.PENDING_TOOL
        latency_ms = int((time.perf_counter() - started) * 1000)
        return TaskExecutionResult(
            fragment_id=frag_id,
            action=action,
            status=status,
            output=value,
            summary=summary,
            tool_calls=[{"tool": "memory_tool", "status": status.value}],
            latency_ms=latency_ms,
        )

    handler = tool_registry.get(action)
    if handler is None:
        for tool_name in task.get("tools") or []:
            if tool_name in tool_registry:
                handler = tool_registry[tool_name]
                break

    if handler is not None:
        tool_out = await handler(task, state["upstream_results"], state["active_context"])
        latency_ms = int((time.perf_counter() - started) * 1000)
        return TaskExecutionResult(
            fragment_id=frag_id,
            action=action,
            status=ExecutionStatus.SUCCESS,
            output=tool_out.get("output", tool_out),
            summary=str(tool_out.get("summary", "Executed tool successfully.")),
            citations=list(tool_out.get("citations") or []),
            tool_calls=[{"tool": action, "status": ExecutionStatus.SUCCESS.value}],
            latency_ms=latency_ms,
        )

    llm = ModelRouter().call(
        model_name=settings.default_model,
        temperature=0.0,
        max_tokens=1024,
        thinking=False,
    )
    structured_llm = llm.with_structured_output(ExecutorLLMOutput)
    planned: ExecutorLLMOutput = await structured_llm.ainvoke(
        [
            SystemMessage(content=SYSTEM_PROMPT),
            HumanMessage(content=_format_worker_input(state)),
        ]
    )
    latency_ms = int((time.perf_counter() - started) * 1000)
    tool_calls = (
        [{"tool": action, "status": ExecutionStatus.PENDING_TOOL.value, "proposed_query": planned.proposed_query}]
        if planned.proposed_query
        else []
    )
    return TaskExecutionResult(
        fragment_id=frag_id,
        action=action,
        status=ExecutionStatus.PENDING_TOOL,
        output=planned.output,
        summary=planned.summary,
        citations=planned.citations,
        tool_calls=tool_calls,
        latency_ms=latency_ms,
    )


def build_executor_graph(tool_registry: dict[str, ToolHandler] | None = None) -> CompiledStateGraph:
    registry = tool_registry or {}
    graph = StateGraph(
        ExecutorState,
        input_schema=ExecutorInput,
        output_schema=ExecutorOutputState,
    )
    graph.add_node("run_task", _make_run_task_node(registry))
    graph.add_node("advance_wave", advance_wave_node)
    graph.add_node("finalize_execution", finalize_execution_node)

    graph.add_conditional_edges(
        START,
        dispatch_wave,
        ["run_task", "advance_wave", "finalize_execution"],
    )
    graph.add_edge("run_task", "advance_wave")
    graph.add_conditional_edges(
        "advance_wave",
        dispatch_wave,
        ["run_task", "advance_wave", "finalize_execution"],
    )
    graph.add_edge("finalize_execution", END)
    return graph.compile()


executor_graph = build_executor_graph()


async def executor_node_wrapper(state: ExecutorInput) -> ExecutorOutputState:
    return await executor_graph.ainvoke(state)
