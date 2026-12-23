from collections.abc import Mapping
from threading import Lock
from typing import Any

from langchain_core.callbacks import AsyncCallbackHandler
from langchain_core.outputs import LLMResult
from pydantic import BaseModel, Field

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
    # In Gemini responses output_tokens usually excludes or includes reasoning tokens depending on version;
    # keep calculation simple and transparent using output_tokens + thinking_tokens if output_tokens is smaller.
    billable_output = output_tokens + thinking_tokens if thinking_tokens > 0 and output_tokens < thinking_tokens else output_tokens
    return (input_tokens * in_rate + billable_output * out_rate) / 1_000_000.0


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


class TurnUsageCallbackHandler(AsyncCallbackHandler):
    def __init__(self) -> None:
        super().__init__()
        self._lock = Lock()
        self._by_model: dict[str, ModelUsage] = {}

    async def on_llm_end(self, response: LLMResult, **kwargs: Any) -> None:
        for gen_list in response.generations:
            for gen in gen_list:
                message = getattr(gen, "message", None)
                meta = getattr(message, "usage_metadata", None) if message is not None else None
                if not isinstance(meta, Mapping):
                    continue
                input_tokens = int(meta.get("input_tokens") or 0)
                output_tokens = int(meta.get("output_tokens") or 0)
                total_tokens = int(meta.get("total_tokens") or (input_tokens + output_tokens))
                details = meta.get("output_token_details")
                thinking_tokens = int(details.get("reasoning") or 0) if isinstance(details, Mapping) else 0
                if total_tokens == 0 and input_tokens == 0 and output_tokens == 0:
                    continue
                model_name = _extract_model_name(response, message)
                cost = estimate_cost_usd(model_name, input_tokens, output_tokens, thinking_tokens)
                with self._lock:
                    bucket = self._by_model.setdefault(model_name, ModelUsage())
                    bucket.input_tokens += input_tokens
                    bucket.output_tokens += output_tokens
                    bucket.thinking_tokens += thinking_tokens
                    bucket.total_tokens += total_tokens
                    bucket.calls += 1
                    bucket.estimated_cost_usd = round(bucket.estimated_cost_usd + cost, 8)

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
