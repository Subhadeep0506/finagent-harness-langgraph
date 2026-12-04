import asyncio
import os
import time
from datetime import datetime, timedelta, timezone
from enum import Enum
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from pydantic import BaseModel, Field

from src.config.settings import settings

load_dotenv()

_mem0_dir = Path(settings.mem0_dir).resolve()
_mem0_dir.mkdir(parents=True, exist_ok=True)
_fastembed_dir = Path(settings.storage_dir).resolve() / "fastembed"
_fastembed_dir.mkdir(parents=True, exist_ok=True)
os.environ.setdefault("MEM0_DIR", str(_mem0_dir))
os.environ.setdefault("MEM0_TELEMETRY", "false")
os.environ.setdefault("FASTEMBED_CACHE_PATH", str(_fastembed_dir))

from mem0 import AsyncMemory  # noqa: E402


class VolatilityClass(str, Enum):
    IMMUTABLE_HISTORICAL = "immutable_historical"
    ROLLING_WINDOW = "rolling_window"


_DEFAULT_TTL_SECONDS: dict[VolatilityClass, int] = {
    VolatilityClass.IMMUTABLE_HISTORICAL: 30 * 24 * 3600,
    VolatilityClass.ROLLING_WINDOW: 12 * 3600,
}


class CacheHit(BaseModel):
    id: str
    query: str
    score: float
    semantic_score: float | None = None
    result: Any
    volatility_class: VolatilityClass = VolatilityClass.IMMUTABLE_HISTORICAL
    metadata: dict[str, Any] = Field(default_factory=dict)


def _build_mem0_config(
    *,
    collection_name: str | None = None,
    qdrant_path: str | None = None,
) -> dict[str, Any]:
    resolved_qdrant = Path(qdrant_path or settings.qdrant_path).resolve()
    resolved_qdrant.mkdir(parents=True, exist_ok=True)
    api_key = (
        settings.gemini_api_key
        or settings.google_api_key
        or os.environ.get("GEMINI_API_KEY")
        or os.environ.get("GOOGLE_API_KEY")
        or ""
    )
    return {
        "vector_store": {
            "provider": "qdrant",
            "config": {
                "collection_name": collection_name or settings.cache_collection_name,
                "path": str(resolved_qdrant),
                "on_disk": True,
                "embedding_model_dims": settings.embedding_dims,
            },
        },
        "embedder": {
            "provider": "fastembed",
            "config": {
                "model": settings.embedding_model,
                "embedding_dims": settings.embedding_dims,
            },
        },
        "llm": {
            "provider": "gemini",
            "config": {
                "model": settings.default_model,
                "api_key": api_key,
            },
        },
        "history_db_path": str(_mem0_dir / "history.db"),
    }


class SemanticCache:
    def __init__(
        self,
        *,
        collection_name: str | None = None,
        qdrant_path: str | None = None,
        default_threshold: float | None = None,
    ) -> None:
        self._collection_name = collection_name or settings.cache_collection_name
        self._qdrant_path = qdrant_path or settings.qdrant_path
        self._default_threshold = (
            default_threshold if default_threshold is not None else settings.cache_similarity_threshold
        )
        self._memory: AsyncMemory | None = None
        self._lock = asyncio.Lock()

    async def init(self) -> AsyncMemory:
        if self._memory is not None:
            return self._memory
        async with self._lock:
            if self._memory is None:
                cfg = _build_mem0_config(
                    collection_name=self._collection_name,
                    qdrant_path=self._qdrant_path,
                )
                self._memory = await asyncio.to_thread(AsyncMemory.from_config, cfg)
        return self._memory

    async def set(
        self,
        query: str,
        result: Any,
        *,
        scope_id: str = "finqa_cache",
        volatility_class: VolatilityClass = VolatilityClass.IMMUTABLE_HISTORICAL,
        ttl_seconds: int | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        memory = await self.init()
        ttl = ttl_seconds if ttl_seconds is not None else _DEFAULT_TTL_SECONDS[volatility_class]
        now = time.time()
        expires_at = now + ttl
        expiration_date = (datetime.now(timezone.utc) + timedelta(seconds=ttl)).strftime("%Y-%m-%d")

        payload_meta: dict[str, Any] = {
            **(metadata or {}),
            "result": result,
            "volatility_class": volatility_class.value,
            "cached_at": now,
            "expires_at": expires_at,
        }
        return await memory.add(
            [{"role": "user", "content": query}],
            agent_id=scope_id,
            metadata=payload_meta,
            expiration_date=expiration_date,
            infer=False,
        )

    async def search(
        self,
        query: str,
        *,
        scope_id: str = "finqa_cache",
        threshold: float | None = None,
        top_k: int = 5,
        filters: dict[str, Any] | None = None,
    ) -> list[CacheHit]:
        memory = await self.init()
        effective_threshold = threshold if threshold is not None else self._default_threshold
        effective_filters: dict[str, Any] = {"agent_id": scope_id}
        if filters:
            effective_filters.update(filters)

        raw = await memory.search(
            query=query,
            filters=effective_filters,
            top_k=top_k,
            threshold=effective_threshold,
            explain=True,
        )
        items = raw.get("results", []) if isinstance(raw, dict) else []
        now = time.time()
        hits: list[CacheHit] = []

        for item in items:
            meta = dict(item.get("metadata") or {})
            expires_at = meta.get("expires_at")
            if isinstance(expires_at, (int, float)) and expires_at < now:
                if item.get("id"):
                    await memory.delete(item["id"])
                continue

            vol_raw = meta.get("volatility_class", VolatilityClass.IMMUTABLE_HISTORICAL.value)
            try:
                vol = VolatilityClass(vol_raw)
            except ValueError:
                vol = VolatilityClass.IMMUTABLE_HISTORICAL

            score_details = item.get("score_details") or {}
            sem_score = score_details.get("semantic_score")
            hits.append(
                CacheHit(
                    id=item["id"],
                    query=item.get("memory", ""),
                    score=float(item.get("score") or 0.0),
                    semantic_score=float(sem_score) if sem_score is not None else None,
                    result=meta.get("result"),
                    volatility_class=vol,
                    metadata=meta,
                )
            )

        hits.sort(key=lambda h: h.semantic_score if h.semantic_score is not None else h.score, reverse=True)
        return hits

    async def lookup(
        self,
        query: str,
        *,
        scope_id: str = "finqa_cache",
        threshold: float | None = None,
        top_k: int = 3,
        filters: dict[str, Any] | None = None,
    ) -> CacheHit | None:
        hits = await self.search(
            query,
            scope_id=scope_id,
            threshold=threshold,
            top_k=top_k,
            filters=filters,
        )
        return hits[0] if hits else None

    async def invalidate(self, memory_id: str) -> None:
        memory = await self.init()
        await memory.delete(memory_id)

    async def clear(
        self,
        *,
        scope_id: str = "finqa_cache",
        volatility_class: VolatilityClass | None = None,
        cik: int | str | None = None,
    ) -> int:
        memory = await self.init()
        if volatility_class is None and cik is None:
            all_items = await memory.get_all(filters={"agent_id": scope_id}, limit=10_000)
            count = len(all_items.get("results", [])) if isinstance(all_items, dict) else 0
            await memory.delete_all(agent_id=scope_id)
            return count

        query_filters: dict[str, Any] = {"agent_id": scope_id}
        if volatility_class is not None:
            query_filters["volatility_class"] = volatility_class.value
        if cik is not None:
            query_filters["cik"] = cik

        matched = await memory.get_all(filters=query_filters, limit=10_000)
        items = matched.get("results", []) if isinstance(matched, dict) else []
        for item in items:
            if item.get("id"):
                await memory.delete(item["id"])
        return len(items)

    async def close(self) -> None:
        if self._memory is None:
            return
        client = getattr(self._memory.vector_store, "client", None)
        if client is not None and hasattr(client, "close"):
            await asyncio.to_thread(client.close)
        if hasattr(self._memory, "db") and hasattr(self._memory.db, "close"):
            await asyncio.to_thread(self._memory.db.close)
        self._memory = None


semantic_cache = SemanticCache()


def get_semantic_cache() -> SemanticCache:
    return semantic_cache
