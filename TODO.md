# TODO List for the FinQAgent Harness Build Project

### Agents
- [x] Complete writing the Cache Matcher
- [x] Complete writing the Dissect
- [x] Complete writing the Labeler
- [x] Complete writing the Planner
- [x] Complete writing the Orchestrator
- [x] Complete writing the Executor
- [x] Complete writing the Curator

## Langgraph
- [x] Build the Harness graph pipeline
- [ ] Optimize token usage accross the agents

## Tools
- [x] Write the sandbox code execution tools
- [x] Write the SQL tool
- [x] Write the websearch/web scrape tools
- [x] Write the Ontology tool
  - [x] Add `src/ontology/metrics.yaml` (concept aliases, ordered US-GAAP XBRL tag fallbacks, `period_type`/`qtrs`, derived formulas)
  - [x] Add `src/ontology/schema_rules.yaml` (SUB/NUM/TAG/PRE joins, `segments`/`coreg IS NULL`, `qtrs` rules, entity-name matching rules)
  - [x] Add `src/ontology/taxonomy.yaml` (SIC sector groups & 8-K item codes)
  - [x] Add `src/lib/ontology.py` (Pydantic loader + `lookup_metric`, `get_sector_sics`, `get_sql_rules`)
  - [x] Add `src/core/tools/ontology_tool.py` and register in `build_tool_registry()`
  - [x] Inject matched ontology entries into `sql_tool.py` before `_plan_spec()`
  - [ ] Optional: bootstrap common custom tag aliases from Postgres `tag` + `pre.plabel`

## FastAPI Gateway
- [x] Plug harness graph into FastAPI with SSE streaming & HITL resume

## Frontend
- [x] Allow `@` text search for companies in the composer (e.g., typing `@apple` surfaces matching company names)
- [x] Send tagged metadata alongside the user query to the agent (UI shows `@APPLE INC. @FY2023Q2 @10k what was the gross income?`, agent receives `COMPANY: APPLE INC. FILING YEAR: 2023 Q2 FILING: 10k.`)
- [x] Add more interactivity to the landing page (later)

## Reliability & Follow-ups
- [x] Pass `current_date`, `current_year`, and `latest_db_filing_date` directly in `HarnessState` (available to `dissect`, `planner`, `orchestrator`, `executor`/tools, and `curator`) + temporal freshness-gap rule (`latest`/`this year` past DB cutoff → `web_search`)
- [x] Fix Orchestrator `thinking=True` token budget (`max_tokens` / `thinking_budget` + retry on `OutputParserException`)
- [x] Strengthen Curator grounding / anti-hallucination (never cite `sec_edgar` or plot prior figures when SQL returns `0` rows)
- [x] Add Ticker → CIK lookup (e.g. SEC `company_tickers.json`) for `@AAPL` / `@NVDA` search
- [x] Surface Daytona metadata (`sandbox_id`, `exit_code`, `latency_ms`) in the **Python Audit** tab
- [x] Sync sidebar context files & memory notes to Postgres / LangGraph store instead of `localStorage`
- [x] Run `uv sync` online to restore `en-core-web-sm` if `mem0ai[nlp]` needs it