from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path

import aiosqlite
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

from src.config.settings import settings


def _resolve_db_path(db_path: str | None = None) -> str:
    path = Path(db_path or settings.checkpoint_db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    return str(path)


@asynccontextmanager
async def async_checkpointer(db_path: str | None = None) -> AsyncIterator[AsyncSqliteSaver]:
    resolved = _resolve_db_path(db_path)
    async with AsyncSqliteSaver.from_conn_string(resolved) as saver:
        await saver.setup()
        await saver.conn.execute("PRAGMA busy_timeout=5000;")
        yield saver


@contextmanager
def sync_checkpointer(db_path: str | None = None) -> Iterator[SqliteSaver]:
    resolved = _resolve_db_path(db_path)
    with SqliteSaver.from_conn_string(resolved) as saver:
        saver.setup()
        yield saver


class CheckpointerManager:
    def __init__(self, db_path: str | None = None) -> None:
        self.db_path = _resolve_db_path(db_path)
        self._conn: aiosqlite.Connection | None = None
        self._saver: AsyncSqliteSaver | None = None

    @property
    def saver(self) -> AsyncSqliteSaver:
        if self._saver is None:
            raise RuntimeError("CheckpointerManager is not open. Call open() first.")
        return self._saver

    async def open(self) -> AsyncSqliteSaver:
        if self._saver is not None:
            return self._saver
        self._conn = await aiosqlite.connect(self.db_path)
        self._saver = AsyncSqliteSaver(self._conn)
        await self._saver.setup()
        await self._conn.execute("PRAGMA busy_timeout=5000;")
        return self._saver

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None
            self._saver = None


checkpointer_manager = CheckpointerManager()
