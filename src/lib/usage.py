import json
import uuid
from collections.abc import Mapping
from datetime import datetime, timezone
from threading import Lock
from typing import Any

from langchain_core.callbacks import AsyncCallbackHandler
from langchain_core.outputs import LLMResult
from pydantic import BaseModel, Field

MAX_SPAN_PAYLOAD_CHARS = 32_000

# USD per 1M tokens (input, output)
MODEL_PRICING_PER_1M: dict[str, tuple[float, float]] = {
    "gemini-2.5-flash": (0.30, 2.50),
    "gemini-2.5-flash-lite": (0.10, 0.40),
    "gemini-2.5-pro": (1.25, 10.00),
    "gemini-2.0-flash": (0.10, 0.40),
    "gemini-2.0-flash-lite": (0.075, 0.30),
    "gemini-1.5-flash": (0.075, 0.30),
    "gemini-1.5-pro": (1.25, 5.00),
}
_DEFAULT_PRICING: tuple[float, float] = (0.30, 2.50)

_IGNORED_CHAIN_NAMES = frozenset({
    "RunnableSequence",
    "RunnableParallel",
    "RunnableLambda",
    "ChannelRead",
    "ChannelWrite",
    "_ConfigurableFieldRunnable",
})


def _lookup_pricing(model_name: str) -> tuple[float, float]:
    normalized = model_name.lower().strip()
    if normalized.startswith("models/"):
        normalized = normalized[7:]
    if normalized in MODEL_PRICING_PER_1M:
        return MODEL_PRICING_PER_1M[normalized]
    for prefix, rates in sorted(MODEL_PRICING_PER_1M.items(), key=lambda item: -len(item[0])):
        if normalized.startswith(prefix):
            return rates
    return _DEFAULT_PRICING


def estimate_cost_usd(
    model_name: str,
    input_tokens: int,
    output_tokens: int,
    thinking_tokens: int = 0,
) -> float:
    in_rate, out_rate = _lookup_pricing(model_name)
    billable_output = (
        output_tokens + thinking_tokens
        if thinking_tokens > 0 and output_tokens < thinking_tokens
        else output_tokens
    )
    return (input_tokens * in_rate + billable_output * out_rate) / 1_000_000.0


def _truncate_payload(value: Any, max_chars: int = MAX_SPAN_PAYLOAD_CHARS) -> dict[str, Any] | None:
    if value is None:
        return None
    if isinstance(value, Mapping):
        raw_obj: Any = dict(value)
    else:
        raw_obj = {"value": value}
    try:
        serialized = json.dumps(raw_obj, default=str)
    except Exception:
        serialized = str(raw_obj)
    if len(serialized) <= max_chars:
        try:
            parsed = json.loads(serialized)
            return parsed if isinstance(parsed, dict) else {"value": parsed}
        except Exception:
            return {"value": serialized}
    return {"_truncated": True, "_length": len(serialized), "preview": serialized[:max_chars]}


def _serialize_message(msg: Any) -> Any:
    if msg is None:
        return None
    role = getattr(msg, "type", None) or getattr(msg, "role", None) or msg.__class__.__name__
    content = getattr(msg, "content", None)
    if content is not None:
        return {"role": str(role), "content": content}
    return str(msg)


def _extract_model_name(response: LLMResult, message: Any) -> str:
    resp_meta = getattr(message, "response_metadata", None)
    if isinstance(resp_meta, Mapping):
        for key in ("model_name", "model", "model_version"):
            val = resp_meta.get(key)
            if val:
                return str(val)
    llm_out = response.llm_output
    if isinstance(llm_out, Mapping):
        for key in ("model_name", "model"):
            val = llm_out.get(key)
            if val:
                return str(val)
    return "gemini-2.5-flash"


def _serialized_name(serialized: dict[str, Any] | None, default: str) -> str:
    if not isinstance(serialized, Mapping):
        return default
    if serialized.get("name"):
        return str(serialized["name"])
    ident = serialized.get("id")
    if isinstance(ident, (list, tuple)) and ident:
        return str(ident[-1])
    return default


class ModelUsage(BaseModel):
    input_tokens: int = 0
    output_tokens: int = 0
    thinking_tokens: int = 0
    total_tokens: int = 0
    calls: int = 0
    estimated_cost_usd: float = 0.0


class TokenUsageSummary(BaseModel):
    input_tokens: int = 0
    output_tokens: int = 0
    thinking_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0
    by_model: dict[str, ModelUsage] = Field(default_factory=dict)


def merge_usage(base: TokenUsageSummary | None, extra: TokenUsageSummary | None) -> TokenUsageSummary:
    if base is None:
        return extra.model_copy(deep=True) if extra is not None else TokenUsageSummary()
    if extra is None:
        return base.model_copy(deep=True)

    merged_models: dict[str, ModelUsage] = {
        k: v.model_copy(deep=True) for k, v in base.by_model.items()
    }
    for model, usage in extra.by_model.items():
        if model in merged_models:
            cur = merged_models[model]
            cur.input_tokens += usage.input_tokens
            cur.output_tokens += usage.output_tokens
            cur.thinking_tokens += usage.thinking_tokens
            cur.total_tokens += usage.total_tokens
            cur.calls += usage.calls
            cur.estimated_cost_usd = round(cur.estimated_cost_usd + usage.estimated_cost_usd, 8)
        else:
            merged_models[model] = usage.model_copy(deep=True)

    return TokenUsageSummary(
        input_tokens=base.input_tokens + extra.input_tokens,
        output_tokens=base.output_tokens + extra.output_tokens,
        thinking_tokens=base.thinking_tokens + extra.thinking_tokens,
        total_tokens=base.total_tokens + extra.total_tokens,
        estimated_cost_usd=round(base.estimated_cost_usd + extra.estimated_cost_usd, 8),
        by_model=merged_models,
    )


class TurnUsageCallbackHandler(AsyncCallbackHandler):
    def __init__(self, trace_id: str | None = None) -> None:
        super().__init__()
        self.trace_id = trace_id or str(uuid.uuid4())
        self._lock = Lock()
        self._by_model: dict[str, ModelUsage] = {}
        self._active: dict[str, dict[str, Any]] = {}
        self._completed: list[dict[str, Any]] = []
        self._seq = 0
        self._run_to_span_id: dict[str, uuid.UUID] = {}
        self._run_parent_map: dict[str, str | None] = {}

    def _next_seq(self) -> int:
        self._seq += 1
        return self._seq

    def _resolve_parent_span_id(self, parent_run_id: uuid.UUID | None) -> uuid.UUID | None:
        cur = str(parent_run_id) if parent_run_id is not None else None
        visited: set[str] = set()
        while cur and cur not in visited:
            visited.add(cur)
            if cur in self._run_to_span_id:
                return self._run_to_span_id[cur]
            cur = self._run_parent_map.get(cur)
        return None

    def _start_span(
        self,
        *,
        run_id: uuid.UUID,
        parent_run_id: uuid.UUID | None,
        name: str,
        span_type: str,
        inputs: Any = None,
        model_name: str | None = None,
        meta: dict[str, Any] | None = None,
    ) -> None:
        rid = str(run_id)
        span_id = uuid.uuid4()
        now = datetime.now(timezone.utc)
        with self._lock:
            self._run_parent_map[rid] = str(parent_run_id) if parent_run_id is not None else None
            self._run_to_span_id[rid] = span_id
            self._active[rid] = {
                "id": span_id,
                "trace_id": self.trace_id,
                "parent_span_id": self._resolve_parent_span_id(parent_run_id),
                "name": name,
                "span_type": span_type,
                "status": "ok",
                "model_name": model_name,
                "started_at": now,
                "ended_at": None,
                "latency_ms": None,
                "input_tokens": 0,
                "output_tokens": 0,
                "thinking_tokens": 0,
                "total_tokens": 0,
                "estimated_cost_usd": 0.0,
                "inputs": _truncate_payload(inputs),
                "outputs": None,
                "error": None,
                "meta": dict(meta) if meta else None,
                "seq": self._next_seq(),
            }

    def _finish_span(
        self,
        *,
        run_id: uuid.UUID,
        outputs: Any = None,
        error: str | None = None,
        status: str | None = None,
        extra: dict[str, Any] | None = None,
    ) -> None:
        rid = str(run_id)
        now = datetime.now(timezone.utc)
        with self._lock:
            span = self._active.pop(rid, None)
            if span is None:
                return
            span["ended_at"] = now
            span["latency_ms"] = int(max(0.0, (now - span["started_at"]).total_seconds() * 1000))
            if outputs is not None:
                span["outputs"] = _truncate_payload(outputs)
            if error is not None:
                span["error"] = str(error)[:4000]
                span["status"] = status or "error"
            elif status is not None:
                span["status"] = status
            if extra:
                span.update(extra)
            self._completed.append(span)

    def record_custom_span(
        self,
        *,
        name: str,
        span_type: str = "gate",
        status: str = "ok",
        inputs: Any = None,
        outputs: Any = None,
        error: str | None = None,
        latency_ms: int | None = None,
        meta: dict[str, Any] | None = None,
        max_payload_chars: int = MAX_SPAN_PAYLOAD_CHARS,
    ) -> None:
        now = datetime.now(timezone.utc)
        with self._lock:
            self._completed.append({
                "id": uuid.uuid4(),
                "trace_id": self.trace_id,
                "parent_span_id": None,
                "name": name,
                "span_type": span_type,
                "status": status,
                "model_name": None,
                "started_at": now,
                "ended_at": now,
                "latency_ms": latency_ms,
                "input_tokens": 0,
                "output_tokens": 0,
                "thinking_tokens": 0,
                "total_tokens": 0,
                "estimated_cost_usd": 0.0,
                "inputs": _truncate_payload(inputs, max_chars=max_payload_chars),
                "outputs": _truncate_payload(outputs, max_chars=max_payload_chars),
                "error": str(error)[:4000] if error else None,
                "meta": dict(meta) if meta else None,
                "seq": self._next_seq(),
            })

    async def on_chat_model_start(
        self,
        serialized: dict[str, Any],
        messages: list[list[Any]],
        *,
        run_id: uuid.UUID,
        parent_run_id: uuid.UUID | None = None,
        **kwargs: Any,
    ) -> None:
        inv_params = kwargs.get("invocation_params") or {}
        model = inv_params.get("model") or inv_params.get("model_name") or _serialized_name(serialized, "LLM")
        formatted = [[_serialize_message(m) for m in batch] for batch in (messages or [])]
        self._start_span(
            run_id=run_id,
            parent_run_id=parent_run_id,
            name=_serialized_name(serialized, str(model)),
            span_type="llm",
            inputs={"messages": formatted},
            model_name=str(model),
            meta={"tags": kwargs.get("tags")} if kwargs.get("tags") else None,
        )

    async def on_llm_start(
        self,
        serialized: dict[str, Any],
        prompts: list[str],
        *,
        run_id: uuid.UUID,
        parent_run_id: uuid.UUID | None = None,
        **kwargs: Any,
    ) -> None:
        inv_params = kwargs.get("invocation_params") or {}
        model = inv_params.get("model") or inv_params.get("model_name") or _serialized_name(serialized, "LLM")
        self._start_span(
            run_id=run_id,
            parent_run_id=parent_run_id,
            name=_serialized_name(serialized, str(model)),
            span_type="llm",
            inputs={"prompts": prompts},
            model_name=str(model),
        )

    async def on_llm_end(
        self,
        response: LLMResult,
        *,
        run_id: uuid.UUID | None = None,
        **kwargs: Any,
    ) -> None:
        span_in = 0
        span_out = 0
        span_think = 0
        span_total = 0
        span_cost = 0.0
        span_model: str | None = None
        gen_outputs: list[Any] = []

        for gen_list in response.generations:
            for gen in gen_list:
                message = getattr(gen, "message", None)
                gen_outputs.append(
                    _serialize_message(message) if message is not None else getattr(gen, "text", None)
                )
                meta = getattr(message, "usage_metadata", None) if message is not None else None
                if not isinstance(meta, Mapping):
                    continue
                input_tokens = int(meta.get("input_tokens") or 0)
                output_tokens = int(meta.get("output_tokens") or 0)
                total_tokens = int(meta.get("total_tokens") or (input_tokens + output_tokens))
                details = meta.get("output_token_details")
                thinking_tokens = (
                    int(details.get("reasoning") or 0) if isinstance(details, Mapping) else 0
                )
                if total_tokens == 0 and input_tokens == 0 and output_tokens == 0:
                    continue
                model_name = _extract_model_name(response, message)
                cost = estimate_cost_usd(model_name, input_tokens, output_tokens, thinking_tokens)
                span_in += input_tokens
                span_out += output_tokens
                span_think += thinking_tokens
                span_total += total_tokens
                span_cost += cost
                span_model = model_name
                with self._lock:
                    bucket = self._by_model.setdefault(model_name, ModelUsage())
                    bucket.input_tokens += input_tokens
                    bucket.output_tokens += output_tokens
                    bucket.thinking_tokens += thinking_tokens
                    bucket.total_tokens += total_tokens
                    bucket.calls += 1
                    bucket.estimated_cost_usd = round(bucket.estimated_cost_usd + cost, 8)

        if run_id is not None:
            extra: dict[str, Any] = {
                "input_tokens": span_in,
                "output_tokens": span_out,
                "thinking_tokens": span_think,
                "total_tokens": span_total,
                "estimated_cost_usd": round(span_cost, 8),
            }
            if span_model:
                extra["model_name"] = span_model
            self._finish_span(
                run_id=run_id,
                outputs={"generations": gen_outputs},
                extra=extra,
            )

    async def on_llm_error(
        self,
        error: BaseException,
        *,
        run_id: uuid.UUID,
        **kwargs: Any,
    ) -> None:
        self._finish_span(run_id=run_id, error=str(error))

    async def on_chain_start(
        self,
        serialized: dict[str, Any],
        inputs: dict[str, Any],
        *,
        run_id: uuid.UUID,
        parent_run_id: uuid.UUID | None = None,
        **kwargs: Any,
    ) -> None:
        name = kwargs.get("name") or _serialized_name(serialized, "chain")
        rid = str(run_id)
        if name in _IGNORED_CHAIN_NAMES:
            with self._lock:
                self._run_parent_map[rid] = str(parent_run_id) if parent_run_id is not None else None
            return
        meta = kwargs.get("metadata") or {}
        span_type = "node" if (isinstance(meta, Mapping) and meta.get("langgraph_node")) else "chain"
        self._start_span(
            run_id=run_id,
            parent_run_id=parent_run_id,
            name=str(name),
            span_type=span_type,
            inputs=inputs,
            meta={"langgraph_node": meta.get("langgraph_node")}
            if isinstance(meta, Mapping) and meta.get("langgraph_node")
            else None,
        )

    async def on_chain_end(
        self,
        outputs: dict[str, Any],
        *,
        run_id: uuid.UUID,
        **kwargs: Any,
    ) -> None:
        self._finish_span(run_id=run_id, outputs=outputs)

    async def on_chain_error(
        self,
        error: BaseException,
        *,
        run_id: uuid.UUID,
        **kwargs: Any,
    ) -> None:
        is_interrupt = "GraphInterrupt" in error.__class__.__name__
        self._finish_span(
            run_id=run_id,
            error=None if is_interrupt else str(error),
            status="interrupted" if is_interrupt else "error",
        )

    async def on_tool_start(
        self,
        serialized: dict[str, Any],
        input_str: str,
        *,
        run_id: uuid.UUID,
        parent_run_id: uuid.UUID | None = None,
        **kwargs: Any,
    ) -> None:
        name = kwargs.get("name") or _serialized_name(serialized, "tool")
        self._start_span(
            run_id=run_id,
            parent_run_id=parent_run_id,
            name=str(name),
            span_type="tool",
            inputs=kwargs.get("inputs") if kwargs.get("inputs") is not None else {"input": input_str},
        )

    async def on_tool_end(
        self,
        output: Any,
        *,
        run_id: uuid.UUID,
        **kwargs: Any,
    ) -> None:
        self._finish_span(run_id=run_id, outputs=output)

    async def on_tool_error(
        self,
        error: BaseException,
        *,
        run_id: uuid.UUID,
        **kwargs: Any,
    ) -> None:
        self._finish_span(run_id=run_id, error=str(error))

    def spans(self) -> list[dict[str, Any]]:
        with self._lock:
            done = [dict(s) for s in self._completed]
        return sorted(done, key=lambda s: (s["started_at"], s["seq"]))

    def summary(self) -> TokenUsageSummary:
        with self._lock:
            by_model = {k: v.model_copy(deep=True) for k, v in self._by_model.items()}
        in_tok = sum(v.input_tokens for v in by_model.values())
        out_tok = sum(v.output_tokens for v in by_model.values())
        think_tok = sum(v.thinking_tokens for v in by_model.values())
        tot_tok = sum(v.total_tokens for v in by_model.values())
        cost = round(sum(v.estimated_cost_usd for v in by_model.values()), 8)
        return TokenUsageSummary(
            input_tokens=in_tok,
            output_tokens=out_tok,
            thinking_tokens=think_tok,
            total_tokens=tot_tok,
            estimated_cost_usd=cost,
            by_model=by_model,
        )
