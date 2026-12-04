# finqa-harness — Project Rules & Memory

## Project Overview
Multi-agent financial research assistant. Analysts query SEC EDGAR data (SUB, NUM, TAG, PRE tables) via natural language. The backend runs a LangGraph DAG pipeline exposed through FastAPI with SSE streaming.

**Stack:** Python 3.13, FastAPI, SQLAlchemy 2.x, PostgreSQL (OrbStack), LangGraph, uv (package manager).

---

## Code Style

- **Minimal comments.** No long docstrings. One-line module docstrings only where truly needed. Let the code speak.
- Type hints everywhere. Use `Mapped` / `mapped_column` for all SQLAlchemy models.
- Pydantic v2 (`model_config = {"from_attributes": True}` on ORM schemas).
- `uv` for all package management — never `pip install` directly.
- Async where it matters (FastAPI route handlers, LangGraph nodes). Sync for DB CRUD (SQLAlchemy sync engine).
- No magic strings — use enums for status/role/event-type fields.

---

## Directory Layout

```
src/
  api/
    app.py              # create_app() factory, lifespan, CORS, router registration
    routers/            # one file per resource (users, sessions, messages, approvals, events, tool_calls)
    schemas/            # Pydantic request/response models
  crud/                 # thin CRUD functions — one file per model
  db/
    session.py          # engine, SessionLocal, Base, get_db()
    init_db.py          # init_db() — creates app tables on startup (checkfirst=True)
  lib/
    security.py         # hash_password / verify_password (passlib/bcrypt)
  model/
    enums.py            # MessageRole, ApprovalStatus, EventType, ToolCallStatus
    user.py             # users table
    session.py          # sessions table (conversation threads)
    message.py          # messages table
    approval.py         # approvals table (HITL)
    events.py           # events table (pipeline trace)
    tool_call.py        # tool_calls table
    sec_edgar.py        # Sub, Tag, Num, Pre — read-only, externally managed
  main.py               # uvicorn entry point
```

---

## Database

- **Connection:** `DATABASE_URL` from `.env` → `postgresql+psycopg2://...@pg-sf-loans.orb.local:5432/finqa`
- **App tables** (auto-created on startup): `users`, `sessions`, `messages`, `approvals`, `events`, `tool_calls`
- **SEC EDGAR tables** (pre-existing, never touched by `init_db`): `sub`, `tag`, `num`, `pre`
- All app PKs are `UUID`. Timestamps are `DateTime(timezone=True)`. JSON blobs are `JSONB`.
- Same `Base` and same DB for both app and EDGAR tables.

---

## API

Base prefix: `/api/v1`

| Resource | Router file | Prefix |
|---|---|---|
| Users | `routers/users.py` | `/api/v1/users` |
| Sessions | `routers/sessions.py` | `/api/v1/sessions` |
| Messages | `routers/messages.py` | `/api/v1/sessions/{session_id}/messages` |
| Approvals | `routers/approvals.py` | `/api/v1/sessions/{session_id}/approvals` |
| Events | `routers/events.py` | `/api/v1/sessions/{session_id}/events` |
| ToolCalls | `routers/tool_calls.py` | `/api/v1/messages/{message_id}/tool-calls` |

---

## Build Stages Progress

### ✅ Stage 1 — Backend foundation (complete, 2026-11-30)
- SQLAlchemy models + enums for all app tables
- Full CRUD layer (`src/crud/`)
- Pydantic v2 schemas (`src/api/schemas/`)
- FastAPI routers for all 6 resources (18 endpoints)
- DB init on lifespan startup (`init_db`)
- `src/main.py` uvicorn entry point
- `src/lib/security.py` bcrypt helpers
- Added deps: `uvicorn[standard]`, `passlib[bcrypt]`, `pydantic[email]`, `pydantic-settings`, `python-jose[cryptography]`

### ⬜ Stage 2 — Dual-layer memory system
- LangGraph PostgreSQL checkpointer (short-term thread memory)
- `semantic_cache` table + cosine similarity cache lookup
- `user_memory` table for explicit `MEMORY_WRITE` intent

### ⬜ Stage 3 — Financial ontology layer
- `ontology_concepts` table (XBRL tag mappings)
- SQL generation rules (YAML/JSON injected into SQL agent)
- SIC sector taxonomy + 8-K incident keyword mapping

### ⬜ Stage 4 — LangGraph DAG orchestration
- Wire existing agents into StateGraph
- `get_stream_writer()` custom SSE events per node
- Parallel wave execution (`asyncio.gather`)

### ⬜ Stage 5 — API gateway & streaming
- `POST /api/v1/chat/stream` — SSE via `StreamingResponse`
- `GET /api/v1/threads/{thread_id}/history`
- `GET /api/v1/evidence/{adsh}/{tag}`
- `DELETE /api/v1/cache`
- Heartbeat, disconnect cancellation, seq IDs

---

## To run the server
```bash
uv run uvicorn src.main:app --reload --host 0.0.0.0 --port 8000
```
