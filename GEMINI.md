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
    routers/            # one file per resource (users, sessions, messages, approvals, events, tool_calls, chat)
    schemas/            # Pydantic request/response models
  config/
    settings.py         # Pydantic BaseSettings (.env, local storage paths, model names, Daytona, Ateve, Crawl4AI, SQL limits)
    prompts/            # SYSTEM_PROMPT per agent (dissect, labeler, planner, orchestrator, executor, curator)
  core/
    agents/             # 7 pluggable LangGraph StateGraph subgraphs (dissect, labeler, cache_matcher, planner, orchestrator, executor, curator)
    harness/            # HarnessState/Input/Output, build_harness_graph(), open_harness_graph(), 3 HITL interrupt gates
    tools/              # cache_tool, code_execute_tool, memory_tool, sql_tool, web_search_tool, build_tool_registry()
  crud/                 # thin CRUD functions — one file per model
  db/
    session.py          # engine, SessionLocal, Base, get_db()
    init_db.py          # init_db() — creates app tables on startup (checkfirst=True)
  lib/
    llm.py              # ModelRouter (ChatGoogleGenerativeAI, GEMINI_API_KEY fallback, thinking_budget)
    security.py         # hash_password / verify_password (passlib/bcrypt)
    sql.py              # StructuredQuerySpec, SqlRecipe, allowlisted parameterized query builder & executor
    web_search.py       # AteveSearchClient (AsyncAteve wrapper)
    web_scrape.py       # Crawl4AIScrapeClient (Crawl4AI Cloud REST wrapper)
    sandbox/            # async BaseSandboxEngine, SandboxResult, DaytonaEngine (Daytona v2, ephemeral per-call)
    storage/
      cache.py          # Mem0 AsyncMemory + Qdrant local + FastEmbed (BAAI/bge-small-en-v1.5, 384d)
      checkpoint.py     # LangGraph AsyncSqliteSaver / SqliteSaver + CheckpointerManager (WAL)
      memory.py         # LangGraph AsyncSqliteStore / SqliteStore + MemoryStoreManager (WAL)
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

## Database & Local Storage

- **PostgreSQL (`DATABASE_URL`):** `postgresql+psycopg2://...@pg-sf-loans.orb.local:5432/finqa`
  - **App tables** (auto-created on startup): `users`, `sessions`, `messages`, `approvals`, `events`, `tool_calls`
  - **SEC EDGAR tables** (pre-existing, never touched by `init_db`): `sub`, `tag`, `num`, `pre`
  - All app PKs are `UUID`. Timestamps are `DateTime(timezone=True)`. JSON blobs are `JSONB`.
- **Local storage (`.storage/`, gitignored):**
  - LangGraph checkpointer: `.storage/langgraph/checkpoints.sqlite`
  - LangGraph store: `.storage/langgraph/memory.sqlite`
  - Qdrant vector store: `.storage/qdrant` (collection `finqa_semantic_cache`)
  - Mem0 dir & history: `.storage/mem0` (`MEM0_TELEMETRY=false`)
  - FastEmbed model cache: `.storage/fastembed` (`BAAI/bge-small-en-v1.5`, 384 dims, threshold `0.85`)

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
| Chat | `routers/chat.py` | `/api/v1/chat` (`stream`, `resume`, `invoke`, `threads/{thread_id}`, `cache`) |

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

### ✅ Stage 2 — Local memory, checkpoint, cache & sandbox (complete)
- LangGraph SQLite checkpointer (`src/lib/storage/checkpoint.py`) with `CheckpointerManager`, WAL + busy_timeout
- LangGraph SQLite store (`src/lib/storage/memory.py`) with `MemoryStoreManager` & namespace helpers
- Mem0 semantic cache (`src/lib/storage/cache.py`) with local Qdrant (`on_disk=True`), FastEmbed (`BAAI/bge-small-en-v1.5`), `VolatilityClass` TTLs, and `explain=True` semantic scores
- Daytona v2 async sandbox (`src/lib/sandbox/base.py`, `src/lib/sandbox/daytona_engine.py`) with ephemeral per-call `execute()`/`exec_command()`, `upload_file`/`download_file`, and `SandboxResult`
- Added deps: `langgraph-checkpoint-sqlite`, `fastembed`, `aiosqlite`, `daytona>=2.8.0`, `mem0ai`, `langchain-qdrant`, `langchain-google-genai`

### ✅ Agents layer (complete, 2026-12-22)
All 7 pluggable LangGraph `StateGraph` subgraphs implemented with `get_stream_writer()` events and `src/config/prompts/`:
- `dissect`: atomic splitting with `priority` (1 = highest) and `depends_on`
- `labeler`: parallel `Send` classification (`fresh` | `follow_up` | `remember` | `unclear`)
- `cache_matcher`: parallel `Send` semantic cache lookup (preserves `remember`/`unclear` fragments via passthrough and handles empty fragment lists)
- `planner`: decides `use_cache` per fragment with `plan_summary`
- `orchestrator`: builds sequential `execution_waves` of parallel `TaskSpec`s with `ActionType` and tool assignments
- `executor`: wave-by-wave parallel `Send` execution (`use_cache`, `memory_write`, `ask_clarification`, pluggable `tool_registry`, LLM fallback with `pending_tool` + `proposed_query`)
- `curator`: grounded synthesis with `answer`, `citations`, `chart_payload`, `follow_up_suggestions`, `cacheable_fragment_ids`, and merged `active_context`

### ✅ Harness Graph & HITL Interrupts (complete, 2026-12-22)
- `src/core/harness/state.py`: `InterruptStage`, `HarnessInput`, `HarnessOutput`, `HarnessState` (`history` persisted via `operator.add`, `active_context` merged across turns, per-turn fields reset in `prepare_turn`)
- `src/core/harness/graph.py`: stitches all 7 agent subgraphs with `prepare_turn`, `cache_write`, `finalize_turn`, and 3 side-effect-free `interrupt()` gates (`before_planner_gate`, `after_planner_gate`, `before_executor_gate`) that resume in place via `Command(resume=...)`
- Factories: `build_harness_graph(...)` and `open_harness_graph(...)` (wires `CheckpointerManager`, `MemoryStoreManager`, and default `build_tool_registry(store=store)`)
- Fixed `cache_matcher` passthrough bug (no longer drops `remember`/`unclear` fragments)

### ✅ Lib Implementations & Tools Layer (complete, 2026-12-22)
- `src/lib/sql.py`: allowlisted, parameterized read-only query builder with recipes (`company_lookup`, `filing_facts`, `statement_lines`, `metric_timeseries`, `custom`), `LIMIT` clamping, and 10s `statement_timeout`
- `src/lib/web_search.py`: `AteveSearchClient` (`ateve.AsyncAteve`)
- `src/lib/web_scrape.py`: `Crawl4AIScrapeClient` (Crawl4AI Cloud REST API; reads `CRAWL4AI_API_KEY` with fallback to `CRAWL2AI_API_KEY`)
- `src/core/tools/`: `sql_tool`, `code_execute_tool` (DaytonaEngine + retry), `web_search_tool` (Ateve + conditional Crawl4AI scrape), `cache_tool`, `memory_tool`, and `build_tool_registry()` mapping both `ActionType` values and tool names
- Added deps: `ateve`, `httpx`

### ✅ FastAPI Harness Gateway & SSE Streaming (complete, 2026-12-22)
- `src/api/schemas/chat.py`: `ChatRequest`, `ChatResumeRequest`, `ChatStateResponse`
- `src/api/routers/chat.py`: `POST /api/v1/chat/stream` (SSE: `start`, `progress`, `interrupt`, `complete`, `error`), `POST /api/v1/chat/resume`, `POST /api/v1/chat/invoke`, `GET /api/v1/chat/threads/{thread_id}`, `DELETE /api/v1/chat/cache`
- `src/api/app.py`: manages `CheckpointerManager`, `MemoryStoreManager`, `harness_graph`, and `SemanticCache.close()` in lifespan; fixed duplicate `/` route handler name

### ⬜ Remaining — Ontology & Token Optimization
- Financial ontology layer & ontology tool (XBRL tag mappings, SQL join/period rules, SIC & 8-K taxonomy)
- Token usage optimization across agents

---

## To run the server
```bash
uv run uvicorn src.main:app --reload --host 0.0.0.0 --port 8000
```
