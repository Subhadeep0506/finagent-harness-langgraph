"""Public re-export of all FastAPI routers."""

from src.api.routers.approvals import router as approvals_router
from src.api.routers.chat import router as chat_router
from src.api.routers.edgar import router as edgar_router
from src.api.routers.events import router as events_router
from src.api.routers.memory import router as memory_router
from src.api.routers.messages import router as messages_router
from src.api.routers.sessions import router as sessions_router
from src.api.routers.tool_calls import router as tool_calls_router
from src.api.routers.traces import router as traces_router
from src.api.routers.users import router as users_router

__all__ = [
    "users_router",
    "sessions_router",
    "messages_router",
    "approvals_router",
    "events_router",
    "tool_calls_router",
    "traces_router",
    "chat_router",
    "edgar_router",
    "memory_router",
]
