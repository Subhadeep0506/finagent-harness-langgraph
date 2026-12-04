from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from src.api.routers import (
    approvals_router,
    events_router,
    messages_router,
    sessions_router,
    tool_calls_router,
    users_router,
)
from src.db.init_db import init_db

logger = logging.getLogger(__name__)

API_V1_PREFIX = "/api/v1"


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting up — initialising database tables...")
    init_db()
    logger.info("Startup complete.")
    yield
    logger.info("Shutting down.")


def create_app() -> FastAPI:
    app = FastAPI(
        title="FinQA Harness API",
        description="Backend API for the FinQA multi-agent research assistant.",
        version="0.1.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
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

    @app.get("/health", tags=["health"])
    async def health():
        return {"status": "ok"}

    return app
