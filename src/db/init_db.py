import logging

from sqlalchemy import inspect

from src.db.session import Base, engine

from src.model.user import User  # noqa: F401
from src.model.session import Session  # noqa: F401
from src.model.message import Message  # noqa: F401
from src.model.approval import Approval  # noqa: F401
from src.model.events import Event  # noqa: F401
from src.model.tool_call import ToolCall  # noqa: F401
from src.model.trace_span import TraceSpan  # noqa: F401
from src.model.sec_edgar import Sub, Tag, Num, Pre  # noqa: F401

logger = logging.getLogger(__name__)

_APP_TABLES = {
    "users",
    "sessions",
    "messages",
    "approvals",
    "events",
    "tool_calls",
    "trace_spans",
}


def init_db() -> None:
    """Create all app-owned tables if they do not already exist."""
    inspector = inspect(engine)
    existing = set(inspector.get_table_names())
    missing = _APP_TABLES - existing

    if not missing:
        logger.info("DB init: all app tables already exist — skipping CREATE TABLE.")
        return

    logger.info("DB init: creating tables: %s", ", ".join(sorted(missing)))

    target_metadata = Base.metadata
    tables_to_create = [
        table
        for name, table in target_metadata.tables.items()
        if name in _APP_TABLES
    ]

    Base.metadata.create_all(engine, tables=tables_to_create, checkfirst=True)
    logger.info("DB init: done.")
