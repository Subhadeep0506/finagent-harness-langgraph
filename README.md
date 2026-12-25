# Provenance (`finqa-harness`)

Multi-agent financial research assistant for querying **SEC EDGAR** filings (`sub`, `tag`, `num`, `pre`) and live web sources via natural language. Built with **FastAPI**, **LangGraph**, **PostgreSQL**, and **React / TanStack Start**.

## Features

- **7-agent LangGraph pipeline:** `dissect` → `labeler` → `cache_matcher` → `planner` (structured `PlannerForm` JSON) → deterministic `orchestrator` (wave scheduler) → `executor` (parallel SQL, Daytona Python sandbox, Ateve/Crawl4AI web search, semantic cache, memory) → `curator` (grounded synthesis + charts + citations).
- **Inline Human-in-the-Loop (HITL):** Floating approval/clarification dock directly above the composer (`Enter` to approve, `Esc` to cancel) for unclear queries, plan review, and tool execution approval.
- **Local semantic cache & memory:** Qdrant (local on-disk) + FastEmbed (`BAAI/bge-small-en-v1.5`) + Mem0, plus LangGraph SQLite checkpointer & store.
- **Built-in Traceability / Agent Ops (`/traces`):** Floating observability shell storing nested execution spans, latency waterfalls, token/cost breakdowns, `Rendered | JSON | YAML` payloads, and full LangGraph `graph_state` snapshots in PostgreSQL.

---

## Prerequisites

- **Python 3.13+** and **[uv](https://docs.astral.sh/uv/)**
- **[Bun](https://bun.sh/)** (for the `web/` frontend)
- **Docker** (or OrbStack) for PostgreSQL

---

## 1. Database Setup (PostgreSQL)

Start PostgreSQL using Docker Compose:

```bash
docker compose up -d
```

This launches `postgres:18-alpine` (`container_name: pg-sf-loans`) on port `5432` with default credentials from [docker-compose.yml](docker-compose.yml):
- User: `myuser`
- Password: `password-here`
- Database: `mydb`

> App tables (`users`, `sessions`, `messages`, `approvals`, `events`, `tool_calls`, `trace_spans`) are **created automatically** on backend startup via `init_db()`.

To load the SEC EDGAR Parquet data (`data/parquet/*.parquet`) into the read-only `sub`, `tag`, `num`, and `pre` tables, run the dataset setup script/notebook:
- `utils/dump_data.py` or `notebooks/dataset-setup.ipynb`

---

## 2. Backend Setup (FastAPI + LangGraph)

1. Copy the environment template and fill in your API keys:

   ```bash
   cp .env.example .env
   ```

   Key variables in `.env`:
   ```env
   DATABASE_URL=postgresql+psycopg2://myuser:Pillsgap0506@localhost:5432/mydb
   GEMINI_API_KEY=your_gemini_key
   DAYTONA_API_KEY=your_daytona_key       # Optional: Python math sandbox
   ATEVE_API_KEY=your_ateve_key           # Optional: live web search
   CRAWL4AI_API_KEY=your_crawl4ai_key     # Optional: web scraping
   LANGSMITH_API_KEY=                     # Optional: external tracing
   LANGSMITH_TRACING=false
   ```

2. Install dependencies:

   ```bash
   uv sync
   ```

3. Start the API server:

   ```bash
   uv run uvicorn src.main:app --reload --host 0.0.0.0 --port 8000
   ```

   - Health check: `http://localhost:8000/health`
   - API docs: `http://localhost:8000/docs`

---

## 3. Frontend Setup (`web/`)

1. Install frontend dependencies:

   ```bash
   cd web
   bun install
   ```

2. (Optional) Configure the backend API URL if not running on `http://localhost:8000`:

   ```bash
   cp .env.example .env
   # VITE_API_BASE_URL=http://localhost:8000
   ```

3. Start the dev server:

   ```bash
   bun run dev
   ```

   Open the app in your browser:
   - **Workspace (Chat):** `/app`
   - **Traceability (Agent Ops):** `/traces` (also accessible from the sidebar profile menu)

4. Production build:

   ```bash
   bun run build
   ```

---

## Running Tests

**Backend unit tests:**
```bash
uv run python -m unittest tests/test_traces.py tests/test_planner_form.py tests/test_reliability.py tests/test_curator_charts.py tests/test_ontology.py tests/test_usage.py
```

**Frontend build check:**
```bash
bun run --cwd web build
```

---

## Project Structure

```text
src/
  api/
    app.py              # FastAPI app factory, lifespan, CORS, routers
    routers/            # users, sessions, messages, approvals, events, tool_calls, traces, chat, edgar, memory
    schemas/            # Pydantic v2 request/response models
  config/
    settings.py         # BaseSettings (.env, local storage, models, API keys)
    prompts/            # System prompts per agent
  core/
    agents/             # dissect, labeler, cache_matcher, planner, orchestrator, executor, curator
    harness/            # HarnessState & compiled LangGraph with 3 HITL gates
    tools/              # sql_tool, code_execute_tool, web_search_tool, cache_tool, memory_tool, ontology_tool
  crud/                 # SQLAlchemy CRUD helpers
  db/                   # Engine, session, init_db()
  lib/                  # llm, sql, ontology, tickers, temporal, usage/span tracker, sandbox, storage
  model/                # ORM models (incl. trace_spans & read-only SEC EDGAR tables)
  main.py               # Uvicorn entry point
web/
  src/
    components/
      workspace/        # Chat UI, Composer, SampleQuestionsCarousel, HitlModal, EvidenceDrawer
      traces/           # TracesPage, SpanPayloadRenderer, TokenCostBreakdown, RunInputOutputTab
    lib/api/            # Backend API & SSE clients
    routes/             # /, /app, /traces
tests/                  # Unit tests
docs/
  samples-queries.md    # 57 test questions across 15 scenarios
```

---

## Local Storage

Runtime artifacts are stored under `.storage/` (gitignored):
- `.storage/langgraph/checkpoints.sqlite` — LangGraph checkpointer
- `.storage/langgraph/memory.sqlite` — LangGraph memory store
- `.storage/qdrant/` — Local Qdrant semantic cache
- `.storage/mem0/` — Mem0 history
- `.storage/fastembed/` — Cached embedding model weights
