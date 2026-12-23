from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from src.api.routers import (
    approvals_router,
    chat_router,
    edgar_router,
    events_router,
    memory_router,
    messages_router,
    sessions_router,
    tool_calls_router,
    traces_router,
    users_router,
)
from src.config.settings import settings
from src.core.harness import build_harness_graph
from src.core.tools import build_tool_registry
from src.db.init_db import init_db
from src.lib.storage.cache import get_semantic_cache
from src.lib.storage.checkpoint import CheckpointerManager
from src.lib.storage.memory import MemoryStoreManager

logger = logging.getLogger(__name__)

API_V1_PREFIX = "/api/v1"


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting up — initialising database tables...")
    init_db()
    ckpt_mgr = CheckpointerManager()
    mem_mgr = MemoryStoreManager()
    saver = await ckpt_mgr.open()
    store = await mem_mgr.open()
    tool_registry = build_tool_registry(store=store)
    app.state.checkpointer_manager = ckpt_mgr
    app.state.memory_store_manager = mem_mgr
    app.state.harness_graph = build_harness_graph(
        checkpointer=saver,
        store=store,
        tool_registry=tool_registry,
    )
    logger.info("Startup complete.")
    try:
        yield
    finally:
        logger.info("Shutting down.")
        await get_semantic_cache().close()
        await mem_mgr.close()
        await ckpt_mgr.close()


def create_app() -> FastAPI:
    app = FastAPI(
        title="FinQA Harness API",
        description="Backend API for the FinQA multi-agent research assistant.",
        version="0.1.0",
        lifespan=lifespan,
    )

    origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins or ["http://localhost:8080"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(users_router, prefix=API_V1_PREFIX)
    app.include_router(sessions_router, prefix=API_V1_PREFIX)
    app.include_router(messages_router, prefix=API_V1_PREFIX)
    app.include_router(approvals_router, prefix=API_V1_PREFIX)
    app.include_router(events_router, prefix=API_V1_PREFIX)
    app.include_router(tool_calls_router, prefix=API_V1_PREFIX)
    app.include_router(traces_router, prefix=API_V1_PREFIX)
    app.include_router(chat_router, prefix=API_V1_PREFIX)
    app.include_router(edgar_router, prefix=API_V1_PREFIX)
    app.include_router(memory_router, prefix=API_V1_PREFIX)

    @app.get("/health", tags=["health"])
    async def health():
        return {"status": "ok"}

    @app.get("/", tags=["health"])
    async def root():
        return {"status": "ok"}

    return app
