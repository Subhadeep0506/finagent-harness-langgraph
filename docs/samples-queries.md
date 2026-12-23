# FinQA Harness — Rigorous Test Question Bank (15 Scenarios · 57 Questions)

> **Dataset Coverage (from `data/parquet/sub.parquet`):**
> - **Rows:** `73,377` SEC filings (`10-Q`: 45,514 · `10-K`: 16,489 · `20-F`: 3,023 · `6-K`: 1,741 · `S-1`/`S-1/A` · `10-K/A` · `10-Q/A`)
> - **Filed Date Cutoff:** **`2024-01-02` → `2026-09-30`** (anything after September 30, 2026 tests the **temporal freshness-gap → `web_search`** rule)
> - **Primary Fiscal Years:** `FY2023`, `FY2024`, `FY2025`, `FY2026`

---

## Summary Matrix

| # | Scenario / Group | Primary Tools & Agents Tested | Questions |
|---|---|---|---:|
| 1 | Basic SQL + Ontology Tag Resolution | `sql_tool`, `ontology_lib`, `dissect`, `curator` | 4 |
| 2 | Multi-Year SQL + Python Math (Margins & Growth) | `sql_tool`, `code_execute_tool`, `composed` chart | 4 |
| 3 | Peer Comparison + Coreference Follow-Ups | `sql_tool`, `active_context`, `bar`/`stacked_bar` | 4 |
| 4 | Full Stack: SQL + Web Search + Python Math | `sql_tool`, `web_search_tool`, `code_execute_tool` | 4 |
| 5 | Web Search + Python Math (No Local DB) | `web_search_tool`, `code_execute_tool` | 4 |
| 6 | Derived Ontology Metrics (Net Debt, D/E, FCF) | `ontology_tool`, `sql_tool`, `code_execute_tool` | 4 |
| 7 | Sector Screening via SIC Taxonomy | `ontology_tool`, `sql_tool`, `scatter` chart | 4 |
| 8 | Temporal Freshness-Gap Detection | `dissect`, `planner`, `orchestrator`, `web_search_tool` | 4 |
| 9 | Memory Write (`remember`) & Cross-Turn Recall | `memory_tool`, `labeler`, `curator`, LangGraph Store | 4 |
| 10 | Semantic Cache Hit vs. Force Refresh | `cache_matcher`, `planner`, `cache_write` | 3 |
| 11 | Ambiguous Queries & HITL Clarification Gate | `labeler`, `before_planner_gate`, `after_planner_gate` | 4 |
| 12 | Zero-Row SQL & Anti-Hallucination Guard | `sql_tool` retry, `curator` grounding guard | 3 |
| 13 | Rich Chart Triggers (Waterfall, Pie/Donut, Area) | `curator` (`ChartType`), `LiveChart` Chart/Table tabs | 4 |
| 14 | Ticker → CIK Resolution & Multi-Company Batch | `/edgar/companies`, `sql_tool`, `code_execute_tool` | 3 |
| 15 | Adversarial / Stress (Mixed Intents, Multi-Wave) | All 7 agents + `sql` + `web` + `python` + `memory` | 4 |
| | **Total** | | **57** |

---

## 1. Basic SQL + Ontology Tag Resolution (`sql_tool`, `ontology`)
- **Q1 (Initial):** `@APPLE INC. @FY2024 @10-K What was Apple's total revenue, gross income, and diluted EPS?`
  - *Expect:* Ontology maps `"total revenue"` → `Revenues`/`RevenueFromContractWithCustomerExcludingAssessedTax`, `"gross income"` → `GrossProfit`, EPS with `uom='USD/shares'`.
- **Q1.1 (Follow-up):** `Break out their cash and cash equivalents and long-term debt from the same filing.`
  - *Expect:* Balance sheet items use `qtrs=0`; reuses Apple CIK / `active_context`.
- **Q1.2 (Follow-up):** `How did those compare to their FY2023 10-K?`
  - *Expect:* Coreference `"those"` resolves to cash & long-term debt.
- **Q1.3 (Follow-up):** `Show the exact SQL table rows in the Table tab and download CSV.`
  - *Expect:* Verifies `LiveChart` Chart/Table tabs & CSV download.

## 2. Multi-Year SQL + Python Math (`sql_tool` + `code_execute_tool`)
- **Q2 (Initial):** `@MSFT @FY2023 @FY2024 @FY2025 Compare Microsoft's annual revenue and gross profit across FY2023–FY2025, and compute gross margin for each year.`
  - *Expect:* Wave 1 `sql_query` → Wave 2 `python_math` (no mental math by Curator). Ideal for **`composed` dual-axis chart** (`$B` bars + `%` margin line).
- **Q2.1 (Follow-up):** `What was the YoY revenue growth rate and gross margin change in basis points from FY2024 to FY2025?`
  - *Expect:* Runs Python sandbox using upstream/context numbers.
- **Q2.2 (Follow-up):** `Compute the 2-year revenue CAGR from FY2023 to FY2025.`
  - *Expect:* `python_math` computes `((FY25/FY23)**0.5 - 1) * 100`.
- **Q2.3 (Follow-up):** `If Microsoft maintains that exact CAGR for the next 3 years, what would FY2028 revenue be?`
  - *Expect:* Pure projection in Daytona sandbox; check `sandbox_id`, `exit_code=0`, `latency_ms` in **Python Audit**.

## 3. Peer Comparison + Coreference (`sql_tool`, `active_context`)
- **Q3 (Initial):** `@AMZN @GOOGL @FY2025 @10-K Compare Amazon and Alphabet on total revenue, operating income, and net income.`
  - *Expect:* Parallel/combined `sql_query`, clean comparison table & `bar` chart with `$` prefix on Y-axis.
- **Q3.1 (Follow-up):** `Now compute operating margin and net margin for both companies and rank them.`
  - *Expect:* Coreference `"both companies"` → AMZN & GOOGL; `python_math` runs ratios + ranking.
- **Q3.2 (Follow-up):** `Add NVIDIA to this comparison for the same fiscal year.`
  - *Expect:* Fetches NVDA only (or re-fetches cleanly) and updates comparison table.
- **Q3.3 (Follow-up):** `Which of the three had the largest absolute dollar gap between revenue and net income?`
  - *Expect:* Resolves `"the three"` to AMZN, GOOGL, NVDA; computes in Python.

## 4. Full Stack: SQL + Web Search + Python Math
- **Q4 (Initial):** `@NVDA @FY2025 @FY2026 Pull NVIDIA's latest revenue and net income from our SEC database, search the web for any earnings releases or guidance announced after September 2026, and compute the % difference between the latest DB annual figure and any newer full-year run-rate or consensus.`
  - *Expect:* Wave 1 parallel `sql_query` + `web_search` (`scrape=true`) → Wave 2 `python_math`.
- **Q4.1 (Follow-up):** `What major analyst price-target changes or product catalysts happened after the last filing date in our database?`
  - *Expect:* Routes to `web_search` only (recognizes DB cutoff `2026-09-30`).
- **Q4.2 (Follow-up):** `Compute how many basis points NVIDIA's operating margin expanded if the latest reported quarter matches the web-reported consensus.`
  - *Expect:* `web_search` + `python_math` combining earlier DB margin.
- **Q4.3 (Follow-up):** `Summarize which claims came from SEC EDGAR vs. live web sources with citations.`
  - *Expect:* Distinct numbered citations for `sec_edgar` vs. `web_search`.

## 5. Web Search + Python Math (No Local DB)
- **Q5 (Initial):** `Search for the latest Federal Reserve federal funds rate and the current 10-year US Treasury yield, then compute the spread in basis points.`
  - *Expect:* `web_search` → `python_math`, zero unnecessary `sql_query`.
- **Q5.1 (Follow-up):** `Search for Apple's and Microsoft's current live stock prices and compute which one has a higher P/E ratio using their latest web-reported EPS.`
  - *Expect:* `web_search` + `python_math` (no SEC DB dependency).
- **Q5.2 (Follow-up):** `Compare the Treasury yield spread to the historical 2024 average from web sources and calculate the bps shift.`
  - *Expect:* Follow-up `web_search` + `python_math`.
- **Q5.3 (Follow-up):** `If a $10,000 portfolio was split 60/40 between those two stocks, calculate the projected dividend income using their latest reported dividend yields.`
  - *Expect:* `web_search` for yields + `python_math` for portfolio income.

## 6. Derived Ontology Metrics (Net Debt, D/E, FCF)
- **Q6 (Initial):** `@JPM @FY2025 @10-K What was JPMorgan Chase's total debt, cash, and stockholders' equity? Also compute Debt-to-Equity and Net Debt.`
  - *Expect:* Ontology expands `net_debt` and `debt_to_equity` into component balance-sheet tags (`qtrs=0`) → `python_math`.
- **Q6.1 (Follow-up):** `Compute the same Net Debt and Debt-to-Equity for @GS and @MS for FY2025.`
  - *Expect:* Reuses derived metric definitions via ontology + Python.
- **Q6.2 (Follow-up):** `Now fetch operating cash flow and capex for @AAPL FY2025 and compute free cash flow.`
  - *Expect:* Ontology expands `free_cash_flow` → `operating_cash_flow` & `capex` (`qtrs=4`).
- **Q6.3 (Follow-up):** `What percentage of Apple's FY2025 total revenue converted into free cash flow (FCF margin)?`
  - *Expect:* `python_math` computes FCF / revenue.

## 7. Sector Screening via SIC Taxonomy
- **Q7 (Initial):** `Find 5 biotech or pharmaceutical companies in our SEC database using SIC codes and show their latest filed revenue and net income.`
  - *Expect:* Ontology matches `biotech_pharma` → `sic` range `[2830..2836]` (`gte`/`lte` filters in `sql_tool`).
- **Q7.1 (Follow-up):** `Filter those to companies with positive operating cash flow and compute their cash runway if any are burning cash.`
  - *Expect:* Uses `python_math` and ontology `cash_runway_months` formula note.
- **Q7.2 (Follow-up):** `Plot a scatter chart of R&D expense vs. revenue for the semiconductor companies in our DB for FY2025.`
  - *Expect:* `semiconductors` → `sic == 3674`, Curator emits `chart_type="scatter"`.
- **Q7.3 (Follow-up):** `Compare the average R&D-to-revenue ratio of those semiconductor firms against @AMD alone.`
  - *Expect:* `sql_tool` + `python_math`.

## 8. Temporal Freshness-Gap Detection
- **Q8 (Initial):** `What is Meta's latest 2026 earnings news and how does Q4 2026 revenue compare to their last filing in our database?`
  - *Expect:* `dissect` preserves `"latest"`/`"Q4 2026"`; `planner` avoids stale cache; `orchestrator` fires `sql_query` + `web_search` because DB cutoff is `2026-09-30`.
- **Q8.1 (Follow-up):** `Verify whether our local database already includes Tesla's Q3 2026 or Q4 2026 10-Q. If not, fetch the highlights from the web.`
  - *Expect:* Checks DB cutoff + `web_search`.
- **Q8.2 (Follow-up):** `What happened with @JPM in the news this year that wouldn't be in a FY2025 10-K?`
  - *Expect:* Freshness-gap routes to `web_search`.
- **Q8.3 (Follow-up):** `Calculate the elapsed days between our database's latest filing date and today's date.`
  - *Expect:* Uses `HarnessState` (`current_date`, `latest_db_filing_date`) + `python_math`.

## 9. Memory Write (`remember`) & Cross-Turn Recall
- **Q9 (Initial):** `Remember: whenever I ask for "liquidity", always include both cash and cash equivalents and marketable securities, and always report dollar values in billions ($B).`
  - *Expect:* `labeler` marks `remember` → `memory_write` persists to LangGraph Store.
- **Q9.1 (Follow-up):** `What is Apple's liquidity in FY2025?`
  - *Expect:* Applies saved preference ($B + cash & marketable securities).
- **Q9.2 (Follow-up):** `Always define "efficiency ratio" for me as SG&A divided by total revenue.`
  - *Expect:* `memory_write` saves custom definition.
- **Q9.3 (Follow-up):** `Check if my saved memory notes still appear after refreshing the browser page.`
  - *Expect:* Verifies `/api/v1/memory/notes` hydration from LangGraph Store.

## 10. Semantic Cache Hit vs. Force Refresh
- **Q10 (Initial):** `@MSFT @FY2024 @10-K What was Microsoft's total revenue and net income?`
  - *Expect:* Cache miss → runs SQL → `cache_write` stores fragment.
- **Q10.1 (Follow-up — same meaning, reworded):** `Tell me Microsoft's FY2024 annual sales and bottom-line profit from the 10-K.`
  - *Expect:* `cache_matcher` returns high semantic score → `planner` sets `use_cache=true` (fast path).
- **Q10.2 (Follow-up — toggle Force Refresh ON):** `Re-run Microsoft's FY2024 annual sales and bottom-line profit from the 10-K.`
  - *Expect:* Bypasses semantic cache and re-executes `sql_tool`.

## 11. Ambiguous Queries & HITL Clarification Gate
- **Q11 (Initial):** `Show me their debt and tell me if it's risky.`
  - *Expect:* No company/period → `labeler` flags `unclear` → `before_planner_gate` triggers HITL clarification form.
- **Q11.1 (Follow-up — resume clarification):** *Select an option (e.g. "Latest 10-K filing") and specify e.g. `Boeing`.*
  - *Expect:* Resumes cleanly in place via `Command(resume=...)` and executes.
- **Q11.2 (Follow-up — ambiguous metric):** `How did they perform recently?`
  - *Expect:* Triggers clarification or asks which metrics/period (`10-K`, `10-Q`, or live web).
- **Q11.3 (Follow-up — plan approval reject/edit):** *At `after_planner_gate`, switch a fragment from `cache` to `fresh` or reject execution.*
  - *Expect:* Respects user override or aborts cleanly with `aborted=true`.

## 12. Zero-Row SQL & Anti-Hallucination Guard
- **Q12 (Initial):** `@FAKECORPXYZ999 @FY2024 @10-K What was FAKECORPXYZ999's revenue and net income?`
  - *Expect:* `sql_tool` retries after 0 rows → Curator says 0 rows returned, **zero `sec_edgar` citations**, `chart_payload` is `null`.
- **Q12.1 (Follow-up):** `What about their gross profit in FY2025? Plot it on a chart.`
  - *Expect:* Still refuses to hallucinate numbers or plot prior-turn charts.
- **Q12.2 (Follow-up):** `Give me Apple's FY2010 10-K revenue from our local database (before our 2024–2026 filing window).`
  - *Expect:* Reports 0 rows in local DB without inventing historical SEC citations.

## 13. Rich Chart Triggers (Waterfall, Pie/Donut, Area, Stacked Bar)
- **Q13 (Initial):** `@AAPL @FY2025 @10-K Break down Apple's revenue, cost of revenue, operating expenses, and net income and show a waterfall bridge from revenue to net income.`
  - *Expect:* `chart_type="waterfall"` with `is_total` bars, emerald/crimson deltas, and toggleable Table tab.
- **Q13.1 (Follow-up):** `Show Apple's FY2025 balance sheet composition (cash, current assets ex-cash, non-current assets) as a donut chart.`
  - *Expect:* `chart_type="donut"`, switcher allows toggling `Pie` ↔ `Donut`.
- **Q13.2 (Follow-up):** `Plot Microsoft's cash and cash equivalents trend across available FY2023–FY2026 filings as an area chart.`
  - *Expect:* `chart_type="area"`, switcher allows toggling `Bar` / `Line` / `Area` / `Stacked`.
- **Q13.3 (Follow-up):** `Compare the debt vs. equity stack of @AAPL, @MSFT, and @AMZN for FY2025 as a stacked bar chart.`
  - *Expect:* `chart_type="stacked_bar"`; test expanding fullscreen modal and downloading CSV.

## 14. Ticker → CIK Resolution & Multi-Company Batch
- **Q14 (Initial):** *Type `@NVDA` in the composer and select it.* `@NVDA @FY2025 @10-K What was NVIDIA's total revenue and R&D expense?`
  - *Expect:* Autocomplete resolves `NVDA` → CIK `0001045810` offline via `src/lib/tickers.py`.
- **Q14.1 (Follow-up):** *Type `@AAPL` and `@BAC` together.* `Compare Apple and Bank of America's total assets and net income in FY2025.`
  - *Expect:* Both ticker lookups resolve correctly and return grounded SQL rows.
- **Q14.2 (Follow-up):** `Calculate net income / total assets (ROA) for both using Python.`
  - *Expect:* Ontology `roa` + `code_execute_tool`.

## 15. Adversarial / Stress (All Tools & Multi-Wave)
- **Q15 (Initial):** `Remember to express all margins in percentages with 2 decimals. Pull @MSFT and @GOOGL FY2024 and FY2025 revenue, operating income, and net income from SEC EDGAR; search the web for any major AI capex or restructuring announcements in 2026; and run Python to compute YoY revenue growth, operating margin, and margin delta in bps for both.`
  - *Expect:* Decomposes into 4+ fragments (`memory_write`, `sql_query`, `web_search`, `python_math`), executes in waves, respects dependency order, synthesizes table + chart + citations.
- **Q15.1 (Follow-up):** `Which company had better operating leverage (operating income growth minus revenue growth) between FY2024 and FY2025? Verify with Python.`
  - *Expect:* Uses upstream/context numbers in Daytona sandbox.
- **Q15.2 (Follow-up):** `Check if either company filed any restructuring or material impairment disclosures in recent 8-K/news.`
  - *Expect:* Ontology 8-K taxonomy (`Item 2.05` / `Item 2.06`) + `web_search`.
- **Q15.3 (Follow-up):** `Re-format the final comparison table inside the Table tab and export it as CSV, then give me 3 concise follow-up diligence questions for an investment committee memo.`
  - *Expect:* Clean executive synthesis + follow-up suggestions.
