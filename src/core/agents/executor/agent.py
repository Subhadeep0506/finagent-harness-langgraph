import json
import time
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.runnables import RunnableConfig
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
        parts.append(f"Recent conversation history:\n{json.dumps(state['history'], default=str)}")
    return "\n\n".join(parts)


def _collect_upstream_results(
    prior_results: list[dict[str, Any]],
    dep_ids: list[str],
) -> list[dict[str, Any]]:
    by_task_id: dict[str, dict[str, Any]] = {}
    by_fragment_id: dict[str, list[dict[str, Any]]] = {}
    for res in prior_results:
        tid = str(res.get("task_id") or "")
        fid = str(res.get("fragment_id") or "")
        if tid:
            by_task_id[tid] = res
        if fid:
            by_fragment_id.setdefault(fid, []).append(res)

    collected: list[dict[str, Any]] = []
    seen: set[int] = set()
    for dep in dep_ids:
        if dep in by_task_id:
            matches = [by_task_id[dep]]
        elif dep in by_fragment_id:
            matches = by_fragment_id[dep]
        else:
            matches = []
        for item in matches:
            obj_id = id(item)
            if obj_id not in seen:
                seen.add(obj_id)
                collected.append(item)
    return collected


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
    full_history = state.get("history") or []
    full_active_context = state.get("active_context") or {}

    sends: list[Send] = []
    for idx, task in enumerate(tasks):
        ctx_spec = task.get("context") if isinstance(task.get("context"), dict) else None
        action = task.get("action", "")

        if ctx_spec is not None:
            dep_ids = list(dict.fromkeys([
                *(str(d) for d in (ctx_spec.get("upstream_ids") or []) if d),
                *(str(d) for d in (task.get("depends_on") or []) if d),
            ]))
            max_turns = max(0, int(ctx_spec.get("max_history_turns", 0) or 0))
            scoped_history = full_history[-max_turns:] if (ctx_spec.get("include_history") and max_turns > 0) else []
            scoped_active_context = full_active_context if ctx_spec.get("include_active_context", True) else {}
            keep_cache_hits = bool(ctx_spec.get("include_cache_hits")) or action == ActionType.USE_CACHE.value
        else:
            dep_ids = [str(d) for d in (task.get("depends_on") or []) if d]
            scoped_history = full_history[-6:]
            scoped_active_context = full_active_context
            keep_cache_hits = True

        upstream = _collect_upstream_results(prior_results, dep_ids)
        frag = dict(_find_fragment(fragments, task.get("fragment_id", "")))
        if not keep_cache_hits and "cache_hits" in frag:
            frag.pop("cache_hits", None)

        sends.append(
            Send(
                "run_task",
                {
                    "task": task,
                    "wave": wave_obj.get("wave", wave_idx + 1),
                    "index": idx,
                    "fragment": frag,
                    "upstream_results": upstream,
                    "query": state.get("query", ""),
                    "history": scoped_history,
                    "active_context": scoped_active_context,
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


def _get_callbacks(config: RunnableConfig | None) -> tuple[list[Any], uuid.UUID | None]:
    if not isinstance(config, dict):
        return [], None
    raw_cb = config.get("callbacks")
    handlers: list[Any] = []
    parent_id = None
    if hasattr(raw_cb, "handlers") and isinstance(raw_cb.handlers, list):
        handlers = list(raw_cb.handlers)
        parent_id = getattr(raw_cb, "parent_run_id", None)
    elif isinstance(raw_cb, list):
        handlers = list(raw_cb)
    if parent_id is None:
        parent_id = config.get("run_id")
    if parent_id is not None and not isinstance(parent_id, uuid.UUID):
        try:
            parent_id = uuid.UUID(str(parent_id))
        except Exception:
            parent_id = None
    return [h for h in handlers if hasattr(h, "on_tool_start") and hasattr(h, "on_tool_end")], parent_id


async def _emit_tool_start(
    callbacks: list[Any],
    parent_run_id: uuid.UUID | None,
    *,
    name: str,
    inputs: dict[str, Any],
) -> uuid.UUID:
    tool_run_id = uuid.uuid4()
    for cb in callbacks:
        try:
            await cb.on_tool_start(
                {"name": name},
                json.dumps(inputs, default=str),
                run_id=tool_run_id,
                parent_run_id=parent_run_id,
                name=name,
                inputs=inputs,
            )
        except Exception:
            pass
    return tool_run_id


async def _emit_tool_end(callbacks: list[Any], tool_run_id: uuid.UUID, output: Any) -> None:
    for cb in callbacks:
        try:
            await cb.on_tool_end(output, run_id=tool_run_id)
        except Exception:
            pass


async def _emit_tool_error(callbacks: list[Any], tool_run_id: uuid.UUID, error: BaseException) -> None:
    for cb in callbacks:
        try:
            await cb.on_tool_error(error, run_id=tool_run_id)
        except Exception:
            pass


def _make_run_task_node(tool_registry: dict[str, ToolHandler]):
    async def run_task_node(
        state: ExecutorWorkerState,
        config: RunnableConfig | None = None,
        *,
        store: BaseStore | None = None,
    ) -> dict[str, list[dict[str, Any]]]:
        writer = get_stream_writer()
        started = time.perf_counter()
        task = state["task"]
        task_id = str(task.get("task_id") or task.get("fragment_id") or "")
        frag_id = task.get("fragment_id", "")
        action = task.get("action", "")
        writer({"node": "executor", "status": "running", "task_id": task_id, "fragment_id": frag_id, "action": action, "wave": state["wave"]})

        callbacks, parent_run_id = _get_callbacks(config)
        try:
            result = await _execute_task(state, tool_registry, store, started, callbacks, parent_run_id)
        except Exception as exc:
            latency_ms = int((time.perf_counter() - started) * 1000)
            result = TaskExecutionResult(
                task_id=task_id,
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
    callbacks: list[Any] | None = None,
    parent_run_id: uuid.UUID | None = None,
) -> TaskExecutionResult:
    task = state["task"]
    task_id = str(task.get("task_id") or task.get("fragment_id") or "")
    frag_id = task.get("fragment_id", "")
    action = task.get("action", "")
    cbs = callbacks or []

    if action == ActionType.USE_CACHE.value:
        hits = state["fragment"].get("cache_hits") or []
        top_hit = hits[0] if hits else None
        tool_run_id = await _emit_tool_start(
            cbs,
            parent_run_id,
            name="cache_tool",
            inputs={"fragment_id": frag_id, "query": task.get("query", "")},
        )
        latency_ms = int((time.perf_counter() - started) * 1000)
        if top_hit is not None:
            out = {
                "cache_id": top_hit.get("id"),
                "query": top_hit.get("query", ""),
                "score": top_hit.get("semantic_score") or top_hit.get("score"),
                "result": top_hit.get("result"),
            }
            await _emit_tool_end(cbs, tool_run_id, out)
            return TaskExecutionResult(
                task_id=task_id,
                fragment_id=frag_id,
                action=action,
                status=ExecutionStatus.CACHED,
                output=top_hit.get("result"),
                summary=f"Resolved from semantic cache (match: {top_hit.get('query', '')}).",
                citations=[{"source": "cache", "cache_id": top_hit.get("id")}],
                tool_calls=[{"tool": "cache_tool", "status": ExecutionStatus.CACHED.value}],
                latency_ms=latency_ms,
            )
        await _emit_tool_end(cbs, tool_run_id, {"hit": False})

    if action == ActionType.ASK_CLARIFICATION.value:
        latency_ms = int((time.perf_counter() - started) * 1000)
        return TaskExecutionResult(
            task_id=task_id,
            fragment_id=frag_id,
            action=action,
            status=ExecutionStatus.NEEDS_CLARIFICATION,
            summary=f"Could you clarify: {task.get('query', '')}",
            latency_ms=latency_ms,
        )

    if action == ActionType.MEMORY_WRITE.value:
        user_id = str((state.get("active_context") or {}).get("user_id", "default"))
        value = {"query": task.get("query", ""), "fragment_id": frag_id}
        tool_run_id = await _emit_tool_start(
            cbs,
            parent_run_id,
            name="memory_tool",
            inputs={"user_id": user_id, **value},
        )
        if store is not None:
            try:
                await aput_memory(store, user_id, frag_id or "note", value, MemoryNamespace.PREFERENCES)
            except Exception as exc:
                await _emit_tool_error(cbs, tool_run_id, exc)
                raise
            summary = "Saved preference to user memory."
            status = ExecutionStatus.SUCCESS
        else:
            summary = "No store attached; memory write queued."
            status = ExecutionStatus.PENDING_TOOL
        await _emit_tool_end(cbs, tool_run_id, {"status": status.value, "summary": summary, "value": value})
        latency_ms = int((time.perf_counter() - started) * 1000)
        return TaskExecutionResult(
            task_id=task_id,
            fragment_id=frag_id,
            action=action,
            status=status,
            output=value,
            summary=summary,
            tool_calls=[{"tool": "memory_tool", "status": status.value}],
            latency_ms=latency_ms,
        )

    handler = tool_registry.get(action)
    resolved_tool_name = (task.get("tools") or [None])[0] or action
    if handler is None:
        for tool_name in task.get("tools") or []:
            if tool_name in tool_registry:
                handler = tool_registry[tool_name]
                resolved_tool_name = tool_name
                break

    if handler is not None:
        tool_inputs = {
            "action": action,
            "task_id": task_id,
            "fragment_id": frag_id,
            "query": task.get("query"),
            "instructions": task.get("instructions"),
            "upstream_count": len(state["upstream_results"]),
        }
        tool_run_id = await _emit_tool_start(
            cbs,
            parent_run_id,
            name=str(resolved_tool_name),
            inputs=tool_inputs,
        )
        try:
            tool_out = await handler(task, state["upstream_results"], state["active_context"])
        except Exception as exc:
            await _emit_tool_error(cbs, tool_run_id, exc)
            raise
        await _emit_tool_end(cbs, tool_run_id, tool_out)
        latency_ms = int((time.perf_counter() - started) * 1000)
        output_payload = tool_out.get("output", tool_out)
        summary = str(tool_out.get("summary", "Executed tool successfully."))
        tool_failed = isinstance(output_payload, dict) and output_payload.get("ok") is False
        exec_status = ExecutionStatus.ERROR if tool_failed else ExecutionStatus.SUCCESS
        err_msg = (
            str(output_payload.get("error") or summary)
            if tool_failed and isinstance(output_payload, dict)
            else None
        )
        return TaskExecutionResult(
            task_id=task_id,
            fragment_id=frag_id,
            action=action,
            status=exec_status,
            output=output_payload,
            summary=summary,
            citations=list(tool_out.get("citations") or []),
            tool_calls=[{"tool": str(resolved_tool_name), "status": exec_status.value}],
            error=err_msg,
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
        task_id=task_id,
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
