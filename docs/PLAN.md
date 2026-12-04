## Part 1: UI/UX Design Specification

The interface must solve a core trust problem in financial AI: analysts will not trust a synthesized number unless they can inspect the exact SQL rows, XBRL metric definitions, and verbatim SEC footnote paragraphs behind it in under two clicks.

### 1. Spatial Layout (Three-Pane Analytical Workspace)

* **Left Rail — Session & Entity Context (240px collapsible):**
* **Conversation Threads:** Grouped by research session (`thread_id`) with auto-generated company/ticker badges.
* **Active Entity Pinboard:** Displays companies (`CIK` + Ticker) and fiscal periods currently held in short-term conversation memory so the user sees what pronouns like *"those companies"* or *"their Q3 debt"* resolve to.
* **User profile:** Clicking on user profile opens a popover menu with settings, memory and context items. Settings allows editing settings, manage memroy and add, remove, update context.

* **Center Canvas — Conversational Research Stream (Fluid width):**
* **Prompt Composer:** Multi-line input with quick-insert filter chips (`@Company/Ticker`, `@FiscalYear`, `@FilingType: 10-K | 10-Q | 8-K`) and an toggleable **"Force Refresh (Bypass Semantic Cache)"** switch.
* **Inline Execution Trace Accordion:** Collapses neatly once answered, expanding on click to show decomposed sub-queries, cache hits/misses, SQL queries executed, tools called, web searches done, and Python calculation logs, along with their latency and status color/warning signs. Each trace event is parallelly shown in Right sidebar explained below. Tapping an event expands its parallel on right drawer/sidebar, showing detailed info for events and retrieved table/context rendered properly in table and markdown.
* **Grounded Response Cards:** Combines narrative synthesis with interactive financial comparison tables, inline sparklines/bar charts for multi-quarter trends, checkboxes for data entries and approvals to be logged and numbered citation badges (`[1]`, `[2]`) linked directly to the right-hand evidence drawer.
* **Human-in-the-loop Modal:** There might be cases when user might be asked for approval, queries for gaps or some other cases, in that case a modal will be shown, which user needs to respond to.


* **Right Drawer — Verifiable Evidence Inspector (380px contextual slide-over):**
* **Tab 1 — SQL & Data Grid:** Displays the generated PostgreSQL query, execution latency, and a sortable/exportable CSV preview of the raw rows returned from `SUB` and `NUM`.
* **Tab 2 — Footnote, 8-K Reader and web search results:** Highlights the exact matched text chunk inside the `TXT` table alongside filing metadata (`adsh`, filing date, form type).
* **Tab 3 — Python Math Audit:** Displays the exact Python formula executed and intermediate variables used for ratios (e.g., Debt-to-Equity, cash runway months).
* Above the keeps updating for each session based on conversations. Changing sessions updates all these al wel based on that sessions' fetched traces and data/context.


### 2. Real-Time Streaming UX States (DAG Execution Feedback)

Because multi-hop SQL joins across millions of rows and footnote retrieval take several seconds, the UI must render live state transitions rather than a static spinner:

1. **Decomposing:** Renders pill badges for each extracted query fragment (`Fragment 1: SQL`, `Fragment 2: Footnote RAG`, `Fragment 3: Python Math`).
2. **Memory Check:** Displays a green `Cache Hit` badge on reused fragments or `Cache Miss → Querying DB` on fresh fragments.
3. **DAG Dependency Graph:** Renders a compact horizontal node progress bar (`[1. Filter Entities] ──▶ [2. Fetch Footnotes] + [3. Compute Runway] ──▶ [4. Grounded Answer]`), lighting up nodes as they execute in parallel or sequence.
4. **Token Streaming:** Streams the final grounded narrative smoothly while locking citation badges until source verification completes.

### 3. Visual & Interaction Principles

* **Typography & Density:** Use tabular monospace numerals (`font-variant-numeric: tabular-nums`) for all financial tables, currency figures, and percentage deltas so columns align vertically.
* **Color Semantics:** Reserve emerald/crimson strictly for financial deltas (`+42.3% Debt`, `-18.0% Cash`) and muted slate/amber badges for pipeline execution states (`Cached`, `SQL Verified`, `8-K Incident`).

---

## Part 2: Backend Development Plan (5 Sequential Stages)

### Stage 1: Atomic Agents & Tool Sandbox

Build and unit-test each worker agent in isolation with strict Pydantic input/output contracts before wiring any graph orchestration.

* **1.1 Query Decomposer & Intent Classifier Agent:**
* Splits complex user prompts into atomic `QueryFragment` objects (`fragment_id`, `text`, `intent`, `depends_on: list[str]`).
* Classifies intent into 5 deterministic buckets: `STRUCTURED_SQL` (financial metrics/screening), `UNSTRUCTURED_RAG` (footnotes/risk disclosures), `COMPUTE_MATH` (ratios, rankings, sensitivity), `WEB_CATALYST` (post-filing news), `MEMORY_WRITE` (user preferences/definitions), `FOLLOW_UP`, or `GIBBERISH`.


* **1.2 Text-to-SQL Agent (PostgreSQL Read-Only):**
* Connects to your local OrbStack PostgreSQL instance using a dedicated **read-only role** (`GRANT SELECT ON ALL TABLES`) with a `statement_timeout = 15000` (15s) guardrail.
* Generates parameterized PostgreSQL queries scoped by ontology-resolved `tag` lists and `adsh` keys, wrapped in a self-correction loop (max 2 retries on `psycopg` syntax/column errors).


* **1.3 Footnote & Incident RAG Agent:**
* Indexes the SEC `TXT` table (and optional 8-K incident filings) using hybrid search: `pgvector` dense embeddings + PostgreSQL `tsvector` BM25 keyword search.
* Enforces **metadata pre-filtering** (`WHERE adsh IN (...)` or `WHERE cik IN (...)`) passed from upstream SQL fragments before running vector similarity so search stays fast and strictly scoped to target companies.


* **1.4 Deterministic Python Sandbox Executor:**
* Executes LLM-generated Pandas/NumPy scripts inside an isolated subprocess or lightweight micro-container with network disabled and a 5-second timeout.
* Ingests JSON outputs from upstream SQL nodes to calculate growth rates, runway months, and rankings—ensuring the aggregator LLM never performs mental arithmetic.


* **1.5 Web Search Agent:**
* Queries external financial news/filings APIs only when a fragment explicitly asks for events occurring *after* the latest SEC quarterly filing date in `SUB`.


* **1.6 Grounded Aggregator Agent:**
* Synthesizes all fragment outputs into a structured response object containing Markdown prose, structured chart/table payloads, and strict `citation_id -> source_record` mappings.


---

### Stage 2: Dual-Layer Memory System

Implement short-term conversational state and long-term semantic caching backed by your existing PostgreSQL instance (`pgvector` + `langgraph-checkpoint-postgres`).

* **2.1 Short-Term Conversation Memory (Coreference & Entity State):**
* Persist full graph state per `thread_id` using LangGraph's PostgreSQL checkpointer.
* Maintain an explicit `ActiveContext` state dictionary tracking resolved entities (`cik`, `company_name`, `ticker`), active fiscal periods (`2024`, `2025Q3`), and previously retrieved `adsh` report IDs so follow-up queries like *"Now check their cash runway"* resolve deterministically without re-querying company names.


* **2.2 Long-Term Temporal Semantic Cache:**
* Store canonicalized fragment embeddings alongside their SQL/tool results in a `semantic_cache` table (`embedding vector`, `normalized_fragment`, `result_json`, `volatility_class`, `created_at`).
* **Volatility Tagging:** Tag fragments querying closed historical SEC filings (`10-K`, `10-Q`) as `IMMUTABLE_HISTORICAL` (long TTL, e.g., 30 days) and fragments querying recent `8-K` incidents or web news as `ROLLING_WINDOW` (short TTL, e.g., 6–24 hours).
* Trigger cache hits only when cosine similarity exceeds `0.94` **and** extracted entity/year filters match exactly.


* **2.3 Explicit Memory Store (`MEMORY_WRITE` Intent):**
* Allow analysts to save custom definitions (e.g., *"Always define Net Debt as Long-Term Debt plus Short-Term Debt minus Cash"*) into a persistent `user_memory` table injected into the Ontology and Planner prompts.



---

### Stage 3: Financial & Relational Ontology Layer

SEC EDGAR data uses XBRL tags that vary across companies and reporting years (e.g., one company reports `LongTermDebtNoncurrent` while another reports `LongTermDebtAndCapitalLeaseObligations`). Without an ontology layer, Text-to-SQL will miss 30–50% of valid rows.

* **3.1 Canonical Financial Concept Dictionary (`ontology_concepts`):**
* Map human financial concepts to ranked lists of official US-GAAP XBRL `tag` names and versions:
* `TOTAL_REVENUE` → `['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'SalesRevenueNet']`
* `CASH_AND_EQUIVALENTS` → `['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents']`
* `TOTAL_DEBT` → `['LongTermDebtNoncurrent', 'LongTermDebt', 'DebtCurrent']`




* **3.2 Relational Join & Period Normalization Rules:**
* Encode strict SQL generation rules in a machine-readable YAML/JSON schema injected into the SQL Agent:
* **Join Path:** `SUB.adsh = NUM.adsh` and `NUM.tag = TAG.tag AND NUM.version = TAG.version`.
* **Period Disambiguation (`qtrs` & `ddate`):** Enforce `qtrs = 4` for annual metrics, `qtrs = 1` for single-quarter income/cash-flow metrics, and `qtrs = 0` for point-in-time balance sheet metrics (Cash, Debt) so the agent never sums four quarterly snapshots into a fake annual balance.
* **Dimension Filtering:** Default to `coreg IS NULL` (consolidated parent entity) unless the user specifically asks for subsidiary breakdowns.




* **3.3 Industry & Incident Taxonomy:**
* Map plain-English sectors (*"healthcare"*, *"biotech"*, *"regional banks"*) to Standard Industrial Classification (`sic`) code ranges in `SUB` (e.g., `sic BETWEEN 2830 AND 2836` for pharma/biotech).
* Map incident keywords (*"lawsuit"*, *"restructuring"*, *"going concern"*, *"default"*) to SEC footnote section types and `8-K` item numbers (e.g., Item 1.03 Bankruptcy, Item 2.04 Triggering Events, Item 8.01 Other Events).



---

### Stage 4: LangGraph Orchestration & DAG Pipeline

Connect Stages 1, 2, and 3 into a semi-deterministic LangGraph `StateGraph` that supports parallel execution and granular UI streaming.

| Node Name | Responsibility | Incoming Edge(s) | Outgoing Routing |
| --- | --- | --- | --- |
| **`ingest_and_resolve`** | Loads `ActiveContext` from checkpointer; rewrites pronouns using short-term memory. | `START` | `decompose_and_classify` |
| **`decompose_and_classify`** | Breaks query into fragments, assigns intents, and attaches ontology concept IDs. | `ingest_and_resolve` | `gibberish_exit` OR `memory_write_node` OR `cache_lookup` |
| **`cache_lookup`** | Queries `semantic_cache` per fragment; marks hits as `RESOLVED`. | `decompose_and_classify` | `dag_planner` |
| **`dag_planner`** | Performs topological sort over unresolved fragments based on `depends_on` edges; groups independent nodes into parallel execution waves. | `cache_lookup` | `execute_wave` |
| **`execute_wave`** | Dispatches current wave's fragments concurrently (`asyncio.gather`) to SQL, RAG, Python, or Web agents; writes results to state & cache. | `dag_planner` | Loop back to `execute_wave` if next dependency wave exists, else `grounded_aggregator` |
| **`grounded_aggregator`** | Synthesizes all resolved fragment payloads, attaches source citations, and updates `ActiveContext`. | `execute_wave` | `END` |

* **Custom Event Streaming Inside Nodes:**
* Use LangGraph's `get_stream_writer()` inside every node to emit structured JSON progress frames (`node_start`, `fragment_decomposed`, `cache_status`, `sql_generated`, `wave_complete`, `citation_verified`) alongside LLM token chunks.



---

### Stage 5: Final Backend Routing & API Gateway

Expose the compiled LangGraph pipeline through a production-grade FastAPI layer optimized for low-latency SSE streaming and observability.

* **5.1 Core REST & Streaming Endpoints:**
* `POST /api/v1/chat/stream`: Accepts `{ thread_id, message, bypass_cache }`, invokes `graph.astream(..., stream_mode=["custom", "updates", "messages"])`, and streams formatted Server-Sent Events (`text/event-stream`) using FastAPI's `EventSourceResponse` / `StreamingResponse`.
* `GET /api/v1/threads/{thread_id}/history`: Hydrates prior conversation turns, pinned entities, and saved evidence artifacts from PostgreSQL checkpoints.
* `GET /api/v1/evidence/{adsh}/{tag}`: Fetches raw SEC filing context and `NUM` table rows when the user clicks a citation badge in the UI to open the Right Evidence Drawer.
* `DELETE /api/v1/cache`: Purges stale semantic cache entries by volatility class or `cik`.


* **5.2 Production Streaming Safeguards:**
* **Headers & Buffering:** Set `Cache-Control: no-cache` and `X-Accel-Buffering: no` so reverse proxies never buffer SSE frames.
* **Heartbeats & Disconnect Cancellation:** Emit `: heartbeat\n\n` every 10 seconds during heavy PostgreSQL aggregations and listen for `request.is_disconnected()` to cancel in-flight LLM/SQL tasks immediately if the user closes the tab.
* **Sequence IDs & Observability:** Attach monotonic `seq` numbers and `trace_id` headers to every SSE frame, and log per-node latency, SQL execution time, and token counts to your observability backend.



---

### Recommended Build & Validation Sequence

1. **Week 1 (Stages 1 & 3):** Build the Ontology YAML/tables first alongside the SQL and Python agents; validate against 15 benchmark financial queries directly in Python to confirm zero period-mismatch (`qtrs`) bugs.
2. **Week 2 (Stage 2):** Add the PostgreSQL checkpointer and temporal semantic cache; verify multi-turn pronoun resolution and cache hit latency (<50ms vs. multi-second SQL joins).
3. **Week 3 (Stages 4 & 5):** Wire the LangGraph DAG waves, attach `get_stream_writer()` events, and expose the FastAPI SSE endpoints.
4. **Week 4 (UI/UX):** Build the three-pane React frontend consuming the SSE event stream, rendering live DAG step pills and the slide-over evidence inspector.