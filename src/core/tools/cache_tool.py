from typing import Any

from src.config.settings import settings
from src.lib.storage.cache import VolatilityClass, get_semantic_cache


async def cache_lookup_tool(
    query: str,
    *,
    scope_id: str = "finqa_cache",
    threshold: float | None = None,
    top_k: int = 3,
) -> dict[str, Any]:
    cache = get_semantic_cache()
    hits = await cache.search(
        query,
        scope_id=scope_id,
        threshold=threshold if threshold is not None else settings.cache_similarity_threshold,
        top_k=top_k,
    )
    if not hits:
        return {"output": None, "hits": [], "summary": "Cache miss.", "citations": []}

    top = hits[0]
    return {
        "output": top.result,
        "hits": [h.model_dump(mode="json") for h in hits],
        "summary": f"Cache hit (score={top.semantic_score or top.score:.3f}): {top.query}",
        "citations": [{"source": "cache", "cache_id": top.id, "snippet": top.query}],
    }


async def cache_store_tool(
    query: str,
    result: Any,
    *,
    scope_id: str = "finqa_cache",
    volatility_class: VolatilityClass = VolatilityClass.IMMUTABLE_HISTORICAL,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    cache = get_semantic_cache()
    stored = await cache.set(
        query,
        result,
        scope_id=scope_id,
        volatility_class=volatility_class,
        metadata=metadata,
    )
    return {"output": stored, "summary": "Stored result in semantic cache.", "citations": []}


async def cache_tool(
    task: dict[str, Any],
    upstream_results: list[dict[str, Any]],
    active_context: dict[str, Any],
) -> dict[str, Any]:
    query = str(task.get("query") or "").strip()
    scope_id = str(active_context.get("scope_id") or "finqa_cache")
    if not query:
        return {"output": None, "summary": "Skipped cache lookup: empty query.", "citations": []}
    return await cache_lookup_tool(query, scope_id=scope_id)
