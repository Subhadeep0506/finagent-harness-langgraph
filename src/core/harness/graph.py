import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.store.base import BaseStore
from langgraph.types import interrupt
from pydantic import BaseModel, Field

from src.config.settings import settings
from src.core.agents.cache_matcher.agent import cache_matcher_graph
from src.core.agents.curator.agent import curator_graph
from src.core.agents.dissect.agent import dissect_graph
from src.core.agents.executor.agent import ToolHandler, build_executor_graph
from src.core.agents.executor.schema import ExecutionStatus
from src.core.agents.labeler.agent import labeler_graph
from src.core.agents.labeler.schema import FragmentLabel
from src.core.agents.orchestrator.agent import orchestrator_graph
from src.core.agents.orchestrator.schema import ActionType
from src.core.agents.planner.agent import planner_graph
from src.core.harness.state import HarnessInput, HarnessOutput, HarnessState, InterruptStage
from src.lib.llm import ModelRouter
from src.lib.storage.cache import get_semantic_cache
from src.lib.storage.checkpoint import CheckpointerManager
from src.lib.storage.memory import MemoryStoreManager
from src.lib.temporal import build_temporal_context, get_latest_db_filing_date

logger = logging.getLogger(__name__)


class ClarificationOption(BaseModel):
    label: str
    description: str = ""
    recommended: bool = False


class ClarificationQuestionSpec(BaseModel):
    fragment_id: str
    header: str = "Clarification"
    question: str
    reason: str = ""
    multi_select: bool = False
    options: list[ClarificationOption] = Field(default_factory=list)


class ClarificationFormOutput(BaseModel):
    questions: list[ClarificationQuestionSpec] = Field(default_factory=list)


async def _build_clarification_questions(
    unclear: list[dict[str, Any]],
    user_query: str,
) -> list[dict[str, Any]]:
    fallback = [
        {
            "fragment_id": f.get("fragment_id", ""),
            "header": "Clarification",
            "query": f.get("query", ""),
            "question": f.get("query", "Could you clarify this request?"),
            "reason": f.get("reason", "More detail is needed before planning."),
            "multi_select": False,
            "options": [
                {"label": "Latest 10-K filing", "description": "Use the most recent annual SEC filing", "recommended": True},
                {"label": "Latest 10-Q filing", "description": "Use the most recent quarterly SEC filing", "recommended": False},
                {"label": "Include live web search", "description": "Pull recent post-filing news & updates", "recommended": False},
            ],
        }
        for f in unclear
    ]
    try:
        llm = ModelRouter().call(
            model_name=settings.default_model,
            temperature=0.0,
            max_tokens=1024,
            thinking=False,
        )
        structured = llm.with_structured_output(ClarificationFormOutput)
        prompt = (
            "Generate concise, helpful clarification form questions (2-4 concrete options each, "
            "marking one recommended=true when sensible) for a financial analyst UI.\n\n"
            f"Original query: {user_query}\n\n"
            f"Unclear fragments: {unclear}"
        )
        out: ClarificationFormOutput = await structured.ainvoke([
            SystemMessage(content="You craft crisp multiple-choice clarification forms like Claude Code for SEC research."),
            HumanMessage(content=prompt),
        ])
        by_id = {q.fragment_id: q for q in out.questions}
        enriched: list[dict[str, Any]] = []
        for idx, frag in enumerate(unclear):
            fid = frag.get("fragment_id", "")
            spec = by_id.get(fid)
            if spec:
                enriched.append({
                    **spec.model_dump(mode="json"),
                    "query": frag.get("query", ""),
                })
            else:
                enriched.append(fallback[idx])
        return enriched
    except Exception as exc:
        logger.warning("Falling back to default clarification options: %s", exc)
        return fallback

APPROVAL_REQUIRED_ACTIONS: frozenset[str] = frozenset({
    ActionType.SQL_QUERY.value,
    ActionType.PYTHON_MATH.value,
    ActionType.WEB_SEARCH.value,
    ActionType.RAG_SEARCH.value,
})

_REJECT_TOKENS = frozenset({"reject", "rejected", "cancel", "no", "abort", "deny"})
_APPROVE_TOKENS = frozenset({"approve", "approved", "yes", "ok", "okay", "proceed", "continue"})


def _parse_approval(response: Any) -> tuple[bool, str]:
    if isinstance(response, bool):
        return response, ""
    if isinstance(response, str):
        normalized = response.strip().lower()
        if normalized in _REJECT_TOKENS:
            return False, response.strip()
        if normalized in _APPROVE_TOKENS:
            return True, ""
        return True, response.strip()
    if isinstance(response, dict):
        action = str(response.get("action", "")).strip().lower()
        if "approved" in response:
            approved = bool(response["approved"])
        elif action in _REJECT_TOKENS:
            approved = False
        else:
            approved = True
        feedback = str(response.get("feedback") or response.get("notes") or response.get("answer") or "").strip()
        return approved, feedback
    return True, ""


def _resolve_clarification(frag_id: str, response: Any) -> str:
    if isinstance(response, str):
        return response.strip()
    if isinstance(response, dict):
        answers = response.get("answers")
        if isinstance(answers, dict) and frag_id in answers:
            return str(answers[frag_id]).strip()
        if frag_id in response:
            return str(response[frag_id]).strip()
        if "answer" in response:
            return str(response["answer"]).strip()
    return str(response).strip() if response is not None else ""


async def prepare_turn_node(state: HarnessState) -> dict[str, Any]:
    writer = get_stream_writer()
    active_context = dict(state.get("active_context") or {})
    if state.get("user_id"):
        active_context["user_id"] = state["user_id"]

    latest_filing = await get_latest_db_filing_date()
    temporal = build_temporal_context(state, latest_db_filing_date=latest_filing)

    writer({"node": "prepare_turn", "status": "started"})
    return {
        "active_context": active_context,
        "current_date": temporal["current_date"],
        "current_year": temporal["current_year"],
        "latest_db_filing_date": temporal["latest_db_filing_date"],
        "history": [{"role": "user", "content": state["query"]}],
        "fragments": [],
        "planner_form": {},
        "fragment_plans": [],
        "plan_summary": "",
        "execution_waves": [],
        "strategy_summary": "",
        "execution_results": [],
        "answer": "",
        "citations": [],
        "chart_payload": None,
        "follow_up_suggestions": [],
        "cacheable_fragment_ids": [],
        "clarifications": [],
        "approvals": [],
        "aborted": False,
    }


async def before_planner_gate_node(state: HarnessState) -> dict[str, Any]:
    writer = get_stream_writer()
    fragments = state.get("fragments") or []
    unclear = [f for f in fragments if f.get("label") == FragmentLabel.UNCLEAR.value]
    if not unclear:
        writer({"node": "before_planner_gate", "status": "skipped"})
        return {}

    questions = await _build_clarification_questions(unclear, state.get("query", ""))
    writer({
        "node": "before_planner_gate",
        "status": "interrupted",
        "stage": InterruptStage.BEFORE_PLANNER.value,
        "question_count": len(questions),
    })

    response = interrupt({
        "stage": InterruptStage.BEFORE_PLANNER.value,
        "reason": "clarification_required",
        "questions": questions,
    })

    clarified_ids = {f.get("fragment_id") for f in unclear}
    updated_fragments: list[dict[str, Any]] = []
    history_notes: list[dict[str, Any]] = []

    for frag in fragments:
        frag_id = frag.get("fragment_id", "")
        if frag_id in clarified_ids:
            answer = _resolve_clarification(frag_id, response)
            if answer:
                updated_query = f"{frag.get('query', '')} (User clarification: {answer})"
                history_notes.append({"role": "user", "content": f"[{frag_id}] {answer}"})
            else:
                updated_query = frag.get("query", "")
            updated_fragments.append({
                **frag,
                "query": updated_query,
                "label": FragmentLabel.FRESH.value,
                "clarified": True,
            })
        else:
            updated_fragments.append(frag)

    clarifications = [
        *(state.get("clarifications") or []),
        {
            "stage": InterruptStage.BEFORE_PLANNER.value,
            "questions": questions,
            "response": response,
        },
    ]
    writer({"node": "before_planner_gate", "status": "resumed"})
    updates: dict[str, Any] = {
        "fragments": updated_fragments,
        "clarifications": clarifications,
    }
    if history_notes:
        updates["history"] = history_notes
    return updates


def after_planner_gate_node(state: HarnessState) -> dict[str, Any]:
    writer = get_stream_writer()
    if not state.get("require_plan_approval", True):
        writer({"node": "after_planner_gate", "status": "skipped"})
        return {}

    fragments_by_id = {f.get("fragment_id"): f for f in (state.get("fragments") or [])}
    enriched_plans: list[dict[str, Any]] = []
    for fp in state.get("fragment_plans") or []:
        fid = fp.get("fragment_id")
        frag = fragments_by_id.get(fid, {})
        hits = frag.get("cache_hits") or []
        top_score = None
        if hits and isinstance(hits[0], dict):
            top_score = hits[0].get("semantic_score") or hits[0].get("score")
        enriched_plans.append({
            **fp,
            "fragment_query": frag.get("query", ""),
            "label": frag.get("label", ""),
            "has_cache_response": bool(frag.get("has_cache_response")),
            "cache_score": top_score,
            "proposed_mode": "cache" if fp.get("use_cache") else "fresh",
        })

    writer({
        "node": "after_planner_gate",
        "status": "interrupted",
        "stage": InterruptStage.AFTER_PLANNER.value,
    })
    response = interrupt({
        "stage": InterruptStage.AFTER_PLANNER.value,
        "reason": "plan_review",
        "planner_form": state.get("planner_form") or {},
        "plan_summary": state.get("plan_summary", ""),
        "fragment_plans": enriched_plans,
        "fragments": state.get("fragments") or [],
    })

    approved, feedback = _parse_approval(response)
    approvals = [
        *(state.get("approvals") or []),
        {
            "stage": InterruptStage.AFTER_PLANNER.value,
            "approved": approved,
            "feedback": feedback,
            "response": response,
        },
    ]

    if not approved:
        writer({"node": "after_planner_gate", "status": "rejected"})
        return {
            "approvals": approvals,
            "aborted": True,
            "answer": feedback or "Plan rejected by user.",
        }

    updates: dict[str, Any] = {"approvals": approvals}
    if isinstance(response, dict) and isinstance(response.get("planner_form"), dict):
        updates["planner_form"] = response["planner_form"]
    if isinstance(response, dict) and isinstance(response.get("fragment_plans"), list):
        updates["fragment_plans"] = response["fragment_plans"]
    elif isinstance(response, dict) and isinstance(response.get("modes"), dict):
        modes = response["modes"]
        updated_plans = []
        skipped_ids: set[str] = set()
        for fp in state.get("fragment_plans") or []:
            fid = fp.get("fragment_id", "")
            mode = str(modes.get(fid, "")).lower()
            if mode == "skip":
                skipped_ids.add(fid)
                continue
            if mode == "cache":
                updated_plans.append({**fp, "use_cache": True})
            elif mode == "fresh":
                updated_plans.append({**fp, "use_cache": False})
            else:
                updated_plans.append(fp)
        updates["fragment_plans"] = updated_plans
        if skipped_ids:
            updates["fragments"] = [
                f for f in (state.get("fragments") or []) if f.get("fragment_id") not in skipped_ids
            ]

        existing_form = updates.get("planner_form") or state.get("planner_form")
        if isinstance(existing_form, dict) and isinstance(existing_form.get("tasks"), list):
            synced_tasks: list[dict[str, Any]] = []
            for task in existing_form["tasks"]:
                fid = str(task.get("fragment_id") or "")
                mode = str(modes.get(fid, "")).lower()
                if mode == "skip":
                    continue
                if mode == "cache":
                    synced_tasks.append({
                        **task,
                        "action": ActionType.USE_CACHE.value,
                        "tools": ["cache_tool"],
                    })
                elif mode == "fresh" and task.get("action") == ActionType.USE_CACHE.value:
                    synced_tasks.append({
                        **task,
                        "action": ActionType.SQL_QUERY.value,
                        "tools": ["sql_tool"],
                    })
                else:
                    synced_tasks.append(task)
            updates["planner_form"] = {**existing_form, "tasks": synced_tasks}
    if feedback:
        existing_summary = state.get("plan_summary", "")
        updates["plan_summary"] = f"{existing_summary}\nUser feedback: {feedback}".strip()
        updates["history"] = [{"role": "user", "content": f"Plan feedback: {feedback}"}]

    writer({"node": "after_planner_gate", "status": "resumed"})
    return updates


def before_executor_gate_node(state: HarnessState) -> dict[str, Any]:
    writer = get_stream_writer()
    if not state.get("require_execution_approval", True):
        writer({"node": "before_executor_gate", "status": "skipped"})
        return {}

    waves = state.get("execution_waves") or []
    gated_tasks: list[dict[str, Any]] = [
        {
            "wave": wave.get("wave"),
            "task_id": task.get("task_id") or task.get("fragment_id"),
            "fragment_id": task.get("fragment_id"),
            "action": task.get("action"),
            "query": task.get("query"),
            "tools": task.get("tools") or [],
            "mode": task.get("mode") or "parallel",
            "context": task.get("context") or {},
            "instructions": task.get("instructions") or "",
            "rationale": task.get("rationale") or "",
            "scrape": bool(task.get("scrape")),
            "depends_on": task.get("depends_on") or [],
        }
        for wave in waves
        for task in (wave.get("tasks") or [])
        if task.get("action") in APPROVAL_REQUIRED_ACTIONS
    ]
    if not gated_tasks:
        writer({"node": "before_executor_gate", "status": "skipped"})
        return {}

    writer({
        "node": "before_executor_gate",
        "status": "interrupted",
        "stage": InterruptStage.BEFORE_EXECUTOR.value,
        "gated_task_count": len(gated_tasks),
    })
    response = interrupt({
        "stage": InterruptStage.BEFORE_EXECUTOR.value,
        "reason": "execution_approval_required",
        "strategy_summary": state.get("strategy_summary", ""),
        "execution_waves": waves,
        "gated_tasks": gated_tasks,
    })

    approved, feedback = _parse_approval(response)
    approvals = [
        *(state.get("approvals") or []),
        {
            "stage": InterruptStage.BEFORE_EXECUTOR.value,
            "approved": approved,
            "feedback": feedback,
            "response": response,
        },
    ]

    if not approved:
        writer({"node": "before_executor_gate", "status": "rejected"})
        return {
            "approvals": approvals,
            "aborted": True,
            "answer": feedback or "Execution rejected by user.",
        }

    updates: dict[str, Any] = {"approvals": approvals}
    if isinstance(response, dict):
        selected_ids = response.get("selected_fragment_ids")
        query_overrides = response.get("query_overrides") if isinstance(response.get("query_overrides"), dict) else {}
        if isinstance(selected_ids, list) or query_overrides:
            keep = set(selected_ids) if isinstance(selected_ids, list) else None
            filtered_waves: list[dict[str, Any]] = []
            for wave in waves:
                new_tasks = []
                for task in wave.get("tasks") or []:
                    fid = task.get("fragment_id")
                    if keep is not None and task.get("action") in APPROVAL_REQUIRED_ACTIONS and fid not in keep:
                        continue
                    if fid in query_overrides and str(query_overrides[fid]).strip():
                        task = {**task, "query": str(query_overrides[fid]).strip()}
                    new_tasks.append(task)
                if new_tasks:
                    filtered_waves.append({**wave, "tasks": new_tasks})
            updates["execution_waves"] = filtered_waves

    writer({"node": "before_executor_gate", "status": "resumed"})
    return updates


def route_after_gate(state: HarnessState, next_node: str) -> str:
    return "finalize_turn" if state.get("aborted") else next_node


def route_after_executor(state: HarnessState) -> str:
    form = state.get("planner_form")
    if isinstance(form, dict) and form.get("run_curator") is False:
        return "finalize_turn"
    return "curator"


def route_after_curator(state: HarnessState) -> str:
    form = state.get("planner_form")
    if isinstance(form, dict) and form.get("run_cache_write") is False:
        return "finalize_turn"
    return "cache_write"


async def cache_write_node(state: HarnessState) -> dict[str, Any]:
    writer = get_stream_writer()
    cacheable_ids = state.get("cacheable_fragment_ids") or []
    if not cacheable_ids:
        writer({"node": "cache_write", "status": "skipped", "written": 0})
        return {}

    fragments_by_id = {f.get("fragment_id"): f for f in (state.get("fragments") or [])}
    results_by_frag: dict[str, list[dict[str, Any]]] = {}
    for res in state.get("execution_results") or []:
        fid = res.get("fragment_id")
        if fid:
            results_by_frag.setdefault(str(fid), []).append(res)
    scope_id = state.get("scope_id") or "finqa_cache"
    cache = get_semantic_cache()

    preferred_actions = (
        ActionType.PYTHON_MATH.value,
        ActionType.SQL_QUERY.value,
        ActionType.RAG_SEARCH.value,
        ActionType.WEB_SEARCH.value,
    )

    written = 0
    for frag_id in cacheable_ids:
        frag = fragments_by_id.get(frag_id)
        candidates = [
            r for r in (results_by_frag.get(str(frag_id)) or [])
            if r.get("status") == ExecutionStatus.SUCCESS.value
        ]
        if not frag or not candidates:
            continue
        result = next(
            (r for r in candidates if r.get("action") in preferred_actions),
            candidates[0],
        )
        query_text = frag.get("query", "").strip()
        if not query_text:
            continue
        try:
            await cache.set(
                query_text,
                {
                    "output": result.get("output"),
                    "summary": result.get("summary", ""),
                    "citations": result.get("citations") or [],
                },
                scope_id=scope_id,
                metadata={"fragment_id": frag_id, "action": result.get("action", "")},
            )
            written += 1
        except Exception as exc:
            logger.warning("Failed to cache fragment %s: %s", frag_id, exc)

    writer({"node": "cache_write", "status": "completed", "written": written})
    return {}


def finalize_turn_node(state: HarnessState) -> dict[str, Any]:
    writer = get_stream_writer()
    answer = state.get("answer") or ""
    if not answer and not state.get("aborted"):
        summaries = [
            str(r.get("summary") or "").strip()
            for r in (state.get("execution_results") or [])
            if isinstance(r, dict) and str(r.get("summary") or "").strip()
        ]
        if summaries:
            answer = "\n".join(summaries)
    writer({"node": "finalize_turn", "status": "completed", "aborted": bool(state.get("aborted"))})
    return {
        "answer": answer,
        "history": [{"role": "assistant", "content": answer}],
        "citations": state.get("citations") or [],
        "chart_payload": state.get("chart_payload"),
        "follow_up_suggestions": state.get("follow_up_suggestions") or [],
        "execution_results": state.get("execution_results") or [],
        "active_context": state.get("active_context") or {},
        "aborted": bool(state.get("aborted")),
    }


def build_harness_graph(
    *,
    checkpointer: BaseCheckpointSaver | None = None,
    store: BaseStore | None = None,
    tool_registry: dict[str, ToolHandler] | None = None,
) -> CompiledStateGraph:
    executor_subgraph = build_executor_graph(tool_registry=tool_registry)

    graph = StateGraph(
        HarnessState,
        input_schema=HarnessInput,
        output_schema=HarnessOutput,
    )
    graph.add_node("prepare_turn", prepare_turn_node)
    graph.add_node("dissect", dissect_graph)
    graph.add_node("labeler", labeler_graph)
    graph.add_node("cache_matcher", cache_matcher_graph)
    graph.add_node("before_planner_gate", before_planner_gate_node)
    graph.add_node("planner", planner_graph)
    graph.add_node("after_planner_gate", after_planner_gate_node)
    graph.add_node("orchestrator", orchestrator_graph)
    graph.add_node("before_executor_gate", before_executor_gate_node)
    graph.add_node("executor", executor_subgraph)
    graph.add_node("curator", curator_graph)
    graph.add_node("cache_write", cache_write_node)
    graph.add_node("finalize_turn", finalize_turn_node)

    graph.add_edge(START, "prepare_turn")
    graph.add_edge("prepare_turn", "dissect")
    graph.add_edge("dissect", "labeler")
    graph.add_edge("labeler", "cache_matcher")
    graph.add_edge("cache_matcher", "before_planner_gate")
    graph.add_edge("before_planner_gate", "planner")
    graph.add_edge("planner", "after_planner_gate")
    graph.add_conditional_edges(
        "after_planner_gate",
        lambda state: route_after_gate(state, "orchestrator"),
        ["orchestrator", "finalize_turn"],
    )
    graph.add_edge("orchestrator", "before_executor_gate")
    graph.add_conditional_edges(
        "before_executor_gate",
        lambda state: route_after_gate(state, "executor"),
        ["executor", "finalize_turn"],
    )
    graph.add_conditional_edges(
        "executor",
        route_after_executor,
        ["curator", "finalize_turn"],
    )
    graph.add_conditional_edges(
        "curator",
        route_after_curator,
        ["cache_write", "finalize_turn"],
    )
    graph.add_edge("cache_write", "finalize_turn")
    graph.add_edge("finalize_turn", END)

    return graph.compile(checkpointer=checkpointer, store=store)


@asynccontextmanager
async def open_harness_graph(
    *,
    checkpoint_db_path: str | None = None,
    memory_db_path: str | None = None,
    tool_registry: dict[str, ToolHandler] | None = None,
) -> AsyncIterator[CompiledStateGraph]:
    ckpt_mgr = CheckpointerManager(db_path=checkpoint_db_path)
    mem_mgr = MemoryStoreManager(db_path=memory_db_path)
    saver = await ckpt_mgr.open()
    store = await mem_mgr.open()
    try:
        effective_registry = tool_registry
        if effective_registry is None:
            from src.core.tools import build_tool_registry

            effective_registry = build_tool_registry(store=store)
        yield build_harness_graph(
            checkpointer=saver,
            store=store,
            tool_registry=effective_registry,
        )
    finally:
        await mem_mgr.close()
        await ckpt_mgr.close()
