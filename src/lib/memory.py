from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, contextmanager
from enum import Enum
from pathlib import Path
from typing import Any

import aiosqlite
from langgraph.store.base import BaseStore, Item
from langgraph.store.sqlite import AsyncSqliteStore, SqliteStore
from langgraph.store.sqlite.base import SqliteIndexConfig

from src.config.settings import settings


class MemoryNamespace(str, Enum):
    MEMORIES = "memories"
    PREFERENCES = "preferences"
    DEFINITIONS = "definitions"
    CONTEXT = "context"


def _resolve_db_path(db_path: str | None = None) -> str:
    path = Path(db_path or settings.memory_db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    return str(path)


def user_namespace(
    user_id: str,
    category: MemoryNamespace | str = MemoryNamespace.MEMORIES,
) -> tuple[str, str, str]:
    cat = category.value if isinstance(category, MemoryNamespace) else category
    return ("users", user_id, cat)


@asynccontextmanager
async def async_memory_store(
    db_path: str | None = None,
    *,
    index: SqliteIndexConfig | None = None,
) -> AsyncIterator[AsyncSqliteStore]:
    resolved = _resolve_db_path(db_path)
    async with AsyncSqliteStore.from_conn_string(resolved, index=index) as store:
        await store.setup()
        await store.conn.execute("PRAGMA journal_mode=WAL;")
        await store.conn.execute("PRAGMA busy_timeout=5000;")
        yield store


@contextmanager
def sync_memory_store(
    db_path: str | None = None,
    *,
    index: SqliteIndexConfig | None = None,
) -> Iterator[SqliteStore]:
    resolved = _resolve_db_path(db_path)
    with SqliteStore.from_conn_string(resolved, index=index) as store:
        store.setup()
        yield store


class MemoryStoreManager:
    def __init__(
        self,
        db_path: str | None = None,
        *,
        index: SqliteIndexConfig | None = None,
    ) -> None:
        self.db_path = _resolve_db_path(db_path)
        self.index = index
        self._conn: aiosqlite.Connection | None = None
        self._store: AsyncSqliteStore | None = None

    @property
    def store(self) -> AsyncSqliteStore:
        if self._store is None:
            raise RuntimeError("MemoryStoreManager is not open. Call open() first.")
        return self._store

    async def open(self) -> AsyncSqliteStore:
        if self._store is not None:
            return self._store
        self._conn = await aiosqlite.connect(self.db_path, isolation_level=None)
        self._store = AsyncSqliteStore(self._conn, index=self.index)
        await self._store.setup()
        await self._conn.execute("PRAGMA journal_mode=WAL;")
        await self._conn.execute("PRAGMA busy_timeout=5000;")
        return self._store

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None
            self._store = None


memory_store_manager = MemoryStoreManager()


async def aput_memory(
    store: BaseStore,
    user_id: str,
    key: str,
    value: dict[str, Any],
    category: MemoryNamespace | str = MemoryNamespace.MEMORIES,
) -> None:
    await store.aput(user_namespace(user_id, category), key, value)


async def aget_memory(
    store: BaseStore,
    user_id: str,
    key: str,
    category: MemoryNamespace | str = MemoryNamespace.MEMORIES,
) -> Item | None:
    return await store.aget(user_namespace(user_id, category), key)


async def asearch_memories(
    store: BaseStore,
    user_id: str,
    category: MemoryNamespace | str = MemoryNamespace.MEMORIES,
    *,
    query: str | None = None,
    filter: dict[str, Any] | None = None,
    limit: int = 20,
) -> list[Item]:
    return await store.asearch(
        user_namespace(user_id, category),
        query=query,
        filter=filter,
        limit=limit,
    )


async def adelete_memory(
    store: BaseStore,
    user_id: str,
    key: str,
    category: MemoryNamespace | str = MemoryNamespace.MEMORIES,
) -> None:
    await store.adelete(user_namespace(user_id, category), key)
