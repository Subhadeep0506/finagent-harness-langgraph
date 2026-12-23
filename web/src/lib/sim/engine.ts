import { COMPANIES, COMPANY_GROUPS, companyByTicker, hash } from "./data";
import type {
  AssistantMessage,
  CacheStatus,
  Company,
  DagNode,
  Evidence,
  FilingType,
  Fragment,
  ResponsePayload,
  SimEvent,
  TableRow,
  TraceEvent,
  ValueFormat,
} from "./types";

export type Kind = "debt" | "runway" | "margins" | "incident";

export interface Plan {
  kind: Kind;
  entities: Company[];
  period: string | null;
  pronoun: string | null;
  filing: FilingType;
}

/** Reject incomplete demo fixtures rather than silently inventing a missing value. */
function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Incomplete demo fixture");
  return value;
}

/* ---------------- pure helpers (unit tested) ---------------- */

/** A fragment is a hit only when its key is cached and the user did not force a refresh. */
export function resolveCache(
  fragments: Fragment[],
  cachedKeys: string[],
  forceRefresh: boolean,
): Record<string, CacheStatus> {
  const set = new Set(cachedKeys);
  const out: Record<string, CacheStatus> = {};
  for (const f of fragments) out[f.id] = !forceRefresh && set.has(f.cacheKey) ? "hit" : "miss";
  return out;
}

/** Group DAG nodes into waves; nodes in one wave run in parallel. */
export function computeWaves(nodes: DagNode[]): DagNode[][] {
  const done = new Set<string>();
  const waves: DagNode[][] = [];
  let remaining = [...nodes];
  while (remaining.length) {
    const wave = remaining.filter((n) => n.dependsOn.every((d) => done.has(d)));
    if (!wave.length) throw new Error("Cycle in DAG");
    wave.forEach((n) => done.add(n.id));
    waves.push(wave);
    remaining = remaining.filter((n) => !wave.includes(n));
  }
  return waves;
}

export function emptyAssistant(id: string): AssistantMessage {
  return {
    id,
    role: "assistant",
    phase: "decomposing",
    fragments: [],
    cache: {},
    dagNodes: [],
    dag: {},
    trace: [],
    evidence: [],
    text: "",
    citationsVerified: false,
    response: null,
    approvalLog: [],
    totalMs: 0,
  };
}

/** Pure reducer: applies one stream event to an assistant message. */
export function applyEvent(m: AssistantMessage, ev: SimEvent): AssistantMessage {
  switch (ev.type) {
    case "phase":
      return { ...m, phase: ev.phase };
    case "decompose":
      return { ...m, fragments: ev.fragments };
    case "cache":
      return { ...m, cache: { ...m.cache, [ev.fragmentId]: ev.status } };
    case "dag_init":
      return {
        ...m,
        dagNodes: ev.nodes,
        dag: Object.fromEntries(ev.nodes.map((n) => [n.id, "pending" as const])),
      };
    case "dag_node":
      return { ...m, dag: { ...m.dag, [ev.nodeId]: ev.state } };
    case "trace": {
      const idx = m.trace.findIndex((t) => t.id === ev.event.id);
      const trace = [...m.trace];
      if (idx >= 0) {
        const prev = trace[idx];
        const startedAt = prev.startedAt ?? ev.event.startedAt;
        const computedLatency =
          ev.event.latencyMs > 0
            ? ev.event.latencyMs
            : startedAt && ev.event.status !== "running"
              ? Math.max(0, Date.now() - startedAt)
              : prev.latencyMs;
        const mergedMeta =
          prev.meta || ev.event.meta
            ? { ...(prev.meta ?? {}), ...(ev.event.meta ?? {}) }
            : undefined;
        trace[idx] = {
          ...prev,
          ...ev.event,
          startedAt,
          latencyMs: computedLatency,
          meta: mergedMeta,
        };
      } else {
        trace.push(ev.event);
      }
      return { ...m, trace };
    }
    case "evidence":
      return m.evidence.some((e) => e.id === ev.evidence.id)
        ? m
        : { ...m, evidence: [...m.evidence, ev.evidence] };
    case "entities":
      return m;
    case "response":
      return { ...m, response: ev.response, citationsVerified: false };
    case "token":
      return { ...m, text: m.text + ev.text };
    case "citation_verified":
      return { ...m, citationsVerified: true };
    case "final":
      return { ...m, phase: "done", totalMs: ev.totalMs };
  }
}

/* ---------------- prompt analysis ---------------- */

export function detectPeriod(prompt: string): string | null {
  let m = prompt.match(/(20\d\d)\s*-?\s*Q([1-4])/i);
  if (m) return `${m[1]}Q${m[2]}`;
  m = prompt.match(/Q([1-4])\s*(?:FY)?\s*(20\d\d)/i);
  if (m) return `${m[2]}Q${m[1]}`;
  m = prompt.match(/(?:FY\s*)?(20\d\d)/i);
  if (m) return `FY${m[1]}`;
  return null;
}

export function analyzePrompt(
  prompt: string,
  ctx: { entities: Company[]; periods: string[] },
): Plan {
  const p = prompt.toLowerCase();
  const kind: Kind = /8-?k|incident|outage|breach|news|event/.test(p)
    ? "incident"
    : /runway|burn|liquidity|cash/.test(p)
      ? "runway"
      : /debt|leverage|borrow|notes/.test(p)
        ? "debt"
        : "margins";

  const found = new Map<string, Company>();
  for (const c of COMPANIES) {
    const first = required(c.name.split(/[ ,.]/)[0]).toLowerCase();
    if (new RegExp(`(^|[^A-Za-z])@?${c.ticker}([^A-Za-z]|$)`).test(prompt) || p.includes(first)) {
      found.set(c.ticker, c);
    }
  }
  for (const g of COMPANY_GROUPS) {
    if (g.keywords.test(prompt))
      g.tickers.forEach((t) => found.set(t, required(companyByTicker(t))));
  }

  const pronounMatch = prompt.match(/\b(their|those|them|they|these|its)\b/i);
  let entities = [...found.values()];
  let pronoun: string | null = null;
  if (!entities.length && ctx.entities.length) {
    entities = ctx.entities;
    pronoun = pronounMatch ? required(pronounMatch[1]).toLowerCase() : "(implicit)";
  }

  const filingMatch = prompt.match(/\b(10-K|10-Q|8-K)\b/i);
  const filing =
    (filingMatch?.[1]?.toUpperCase() as FilingType | undefined) ??
    (kind === "incident" ? "8-K" : "10-Q");

  const period = detectPeriod(prompt) ?? (pronoun ? (ctx.periods.at(-1) ?? null) : null);
  return { kind, entities, period, pronoun, filing };
}

/* ---------------- scenario building ---------------- */

export interface ScenarioSpec {
  title: string;
  fragments: Fragment[];
  dagNodes: DagNode[];
  preTraces: TraceEvent[];
  nodeWork: Record<string, { trace: TraceEvent; evidence?: Evidence }[]>;
  response: ResponsePayload;
  narrative: string;
  entities: Company[];
  periods: string[];
}

export function quartersEnding(period: string): string[] {
  const m = period.match(/(20\d\d)Q([1-4])/);
  let y = m ? Number(m[1]) : Number(period.replace(/\D/g, "")) || 2025;
  let q = m ? Number(m[2]) : 4;
  const out: string[] = [];
  for (let i = 0; i < 5; i++) {
    out.unshift(`${y}Q${q}`);
    q -= 1;
    if (q === 0) {
      q = 4;
      y -= 1;
    }
  }
  return out;
}

const SCALE: Record<Company["sector"], number> = {
  "Regional Banks": 14000,
  Software: 2600,
  Technology: 60000,
};

function series(c: Company, metric: string, n = 5): number[] {
  const base = SCALE[c.sector] * (0.45 + hash(c.ticker + metric) * 1.1);
  const g = (hash(metric + c.ticker + "g") - 0.42) * 0.09;
  return Array.from({ length: n }, (_, i) => {
    const noise = (hash(`${c.ticker}${metric}${i}`) - 0.5) * 0.03;
    return Math.round(base * (1 + g * (i - (n - 1)) + noise));
  });
}

export function fmtUsd(millions: number): string {
  const a = Math.abs(millions);
  const s = a >= 1000 ? `$${(a / 1000).toFixed(1)}B` : `$${a.toFixed(0)}M`;
  return millions < 0 ? `-${s}` : s;
}
export function fmtPct(x: number, signed = false): string {
  const v = (x * 100).toFixed(1);
  return `${signed && x > 0 ? "+" : ""}${v}%`;
}
export function fmtValue(v: number, f: ValueFormat): string {
  if (f === "usd") return fmtUsd(v);
  if (f === "pct") return fmtPct(v);
  if (f === "ratio") return `${v.toFixed(2)}x`;
  return `${v.toFixed(1)} mo`;
}

function adsh(c: Company, q: string): string {
  const yy = q.slice(2, 4);
  return `${c.cik}-${yy}-${String(Math.floor(hash(c.ticker + q) * 900000) + 100000)}`;
}
function filedDate(q: string): string {
  const y = Number(q.slice(0, 4));
  const qn = Number(q.slice(5)) || 4;
  const month = required([5, 8, 11, 2][qn - 1]);
  return `${qn === 4 ? y + 1 : y}-${String(month).padStart(2, "0")}-${String(
    3 + Math.floor(hash(q) * 20),
  ).padStart(2, "0")}`;
}
function ms(seed: string, lo: number, hi: number): number {
  return Math.round(lo + hash(seed) * (hi - lo));
}

interface KindConfig {
  concept: string;
  tags: string[];
  altTag: string;
  title: (p: string) => string;
  f1: string;
  f2: string;
  f3: string;
  f3Intent: Intent3;
  n1: string;
  n2: string;
  n3: string;
  columns: { label: string; format: ValueFormat }[];
  deltaLabel: string;
  seriesLabel: string;
}
type Intent3 = "COMPUTE_MATH" | "WEB_CATALYST";

const KINDS: Record<Kind, KindConfig> = {
  debt: {
    concept: "LONG_TERM_DEBT",
    tags: ["LongTermDebtNoncurrent", "StockholdersEquity"],
    altTag: "LongTermDebtAndCapitalLeaseObligations",
    title: (p) => `Long-term debt exposure · ${p}`,
    f1: "Fetch long-term debt and equity",
    f2: "Retrieve debt maturity footnotes",
    f3: "Compute debt-to-equity and YoY change",
    f3Intent: "COMPUTE_MATH",
    n1: "Filter entities",
    n2: "Fetch footnotes",
    n3: "Compute leverage",
    columns: [
      { label: "LT debt", format: "usd" },
      { label: "LT debt (yr ago)", format: "usd" },
      { label: "Debt / Equity", format: "ratio" },
    ],
    deltaLabel: "Δ YoY",
    seriesLabel: "LT debt, 5 qtrs",
  },
  runway: {
    concept: "CASH_AND_EQUIVALENTS",
    tags: ["CashAndCashEquivalentsAtCarryingValue", "NetCashProvidedByUsedInOperatingActivities"],
    altTag: "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
    title: (p) => `Cash runway · ${p}`,
    f1: "Fetch cash and operating cash flow",
    f2: "Retrieve liquidity footnotes",
    f3: "Compute cash runway in months",
    f3Intent: "COMPUTE_MATH",
    n1: "Filter entities",
    n2: "Fetch footnotes",
    n3: "Compute runway",
    columns: [
      { label: "Cash & equiv.", format: "usd" },
      { label: "Qtr burn", format: "usd" },
      { label: "Runway", format: "months" },
    ],
    deltaLabel: "Δ QoQ cash",
    seriesLabel: "Cash, 5 qtrs",
  },
  margins: {
    concept: "TOTAL_REVENUE",
    tags: ["RevenueFromContractWithCustomerExcludingAssessedTax", "GrossProfit"],
    altTag: "Revenues",
    title: (p) => `Revenue & gross margin · ${p}`,
    f1: "Fetch revenue and gross profit",
    f2: "Retrieve MD&A segment notes",
    f3: "Compute gross margin and YoY growth",
    f3Intent: "COMPUTE_MATH",
    n1: "Filter entities",
    n2: "Fetch MD&A notes",
    n3: "Compute margins",
    columns: [
      { label: "Revenue (qtr)", format: "usd" },
      { label: "Gross profit", format: "usd" },
      { label: "Gross margin", format: "pct" },
    ],
    deltaLabel: "Δ YoY rev.",
    seriesLabel: "Revenue, 5 qtrs",
  },
  incident: {
    concept: "CASH_AND_EQUIVALENTS",
    tags: ["CashAndCashEquivalentsAtCarryingValue", "Revenues"],
    altTag: "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
    title: (p) => `8-K incidents & post-filing news · ${p}`,
    f1: "Fetch latest cash and revenue",
    f2: "Retrieve 8-K incident disclosures",
    f3: "Search news after latest filing date",
    f3Intent: "WEB_CATALYST",
    n1: "Filter entities",
    n2: "Fetch 8-K items",
    n3: "Web search",
    columns: [
      { label: "Cash & equiv.", format: "usd" },
      { label: "Revenue (qtr)", format: "usd" },
      { label: "8-K filings", format: "ratio" },
    ],
    deltaLabel: "Δ QoQ cash",
    seriesLabel: "Cash, 5 qtrs",
  },
};

export function buildScenario(
  plan: Plan & { period: string },
  ctx: { memory: string[] },
): ScenarioSpec {
  const k = KINDS[plan.kind];
  const ents = plan.entities;
  const tickers = ents.map((e) => e.ticker).join(", ");
  const quarters = quartersEnding(plan.period);
  const last = required(quarters.at(-1));
  const key = `${plan.kind}|${ents
    .map((e) => e.ticker)
    .sort()
    .join(",")}|${plan.period}|${plan.filing}|${ctx.memory.join(";")}`;

  const fragments: Fragment[] = [
    {
      id: "f1",
      text: `${k.f1} for ${tickers} (${plan.period}, ${plan.filing})`,
      intent: "STRUCTURED_SQL",
      dependsOn: [],
      cacheKey: `${key}|sql`,
      volatility: "IMMUTABLE_HISTORICAL",
    },
    {
      id: "f2",
      text: `${k.f2} for ${tickers}`,
      intent: "UNSTRUCTURED_RAG",
      dependsOn: ["f1"],
      cacheKey: `${key}|rag`,
      volatility: plan.kind === "incident" ? "ROLLING_WINDOW" : "IMMUTABLE_HISTORICAL",
    },
    {
      id: "f3",
      text: k.f3,
      intent: k.f3Intent,
      dependsOn: ["f1"],
      cacheKey: `${key}|f3`,
      volatility: k.f3Intent === "WEB_CATALYST" ? "ROLLING_WINDOW" : "IMMUTABLE_HISTORICAL",
    },
  ];
  const dagNodes: DagNode[] = [
    { id: "n1", label: k.n1, dependsOn: [], fragmentId: "f1" },
    { id: "n2", label: k.n2, dependsOn: ["n1"], fragmentId: "f2" },
    { id: "n3", label: k.n3, dependsOn: ["n1"], fragmentId: "f3" },
    { id: "n4", label: "Grounded answer", dependsOn: ["n2", "n3"] },
  ];

  // ---- numbers
  const rows: TableRow[] = ents.map((c) => {
    const s1 = series(c, required(k.tags[0]));
    const s2 = series(c, required(k.tags[1]));
    const latest = required(s1.at(-1));
    const first = required(s1[0]);
    const prev = required(s1.at(-2));
    let values: number[];
    let delta: number;
    if (plan.kind === "debt") {
      const equity = latest / (0.45 + hash(c.ticker + "de") * 1.6);
      values = [latest, first, latest / equity];
      delta = latest / first - 1;
    } else if (plan.kind === "runway") {
      const burn = Math.round(latest * (0.05 + hash(c.ticker + "burn") * 0.11));
      values = [latest, burn, (latest / burn) * 3];
      delta = latest / prev - 1;
    } else if (plan.kind === "margins") {
      const margin = 0.36 + hash(c.ticker + "gm") * 0.42;
      values = [latest, Math.round(latest * margin), margin];
      delta = latest / first - 1;
    } else {
      values = [latest, required(s2.at(-1)), 1 + Math.floor(hash(c.ticker + "8k") * 3)];
      delta = latest / prev - 1;
    }
    return { id: c.ticker, ticker: c.ticker, name: c.name, values, delta, series: s1 };
  });

  // ---- evidence
  const sqlId = `ev-sql-${hash(key + "s")
    .toString(36)
    .slice(2, 8)}`;
  const txtId = `ev-txt-${hash(key + "t")
    .toString(36)
    .slice(2, 8)}`;
  const f3Id = `ev-f3-${hash(key + "p")
    .toString(36)
    .slice(2, 8)}`;
  const sqlLatency = ms(key + "sqlms", 1200, 3400);
  const altUser = ents[ents.length - 1];

  const sqlRows: (string | number)[][] = [];
  for (const c of ents) {
    const responseRow = rows.find((r) => r.ticker === c.ticker);
    if (!responseRow) continue;
    const secondary =
      plan.kind === "debt"
        ? required(responseRow.values[0]) / required(responseRow.values[2])
        : plan.kind === "runway"
          ? -required(responseRow.values[1])
          : required(responseRow.values[1]);
    sqlRows.push([adsh(c, last), c.cik, c.name, plan.filing, last, required(k.tags[1]), secondary]);
    const s = series(c, required(k.tags[0]));
    quarters.forEach((q, i) => {
      sqlRows.push([
        adsh(c, q),
        c.cik,
        c.name,
        q.endsWith("Q4") ? "10-K" : "10-Q",
        q,
        c === altUser ? k.altTag : required(k.tags[0]),
        required(s[i]),
      ]);
    });
  }
  const sql: Evidence = {
    id: sqlId,
    kind: "sql",
    title: `${k.concept} for ${tickers}`,
    latencyMs: sqlLatency,
    query: `-- ontology: ${k.concept} → ${[k.tags[0], k.altTag].join(", ")}
SELECT s.adsh, s.cik, s.name, s.form, n.ddate AS period,
       n.tag, n.value / 1e6 AS value_musd
FROM   sub s
JOIN   num n ON n.adsh = s.adsh
WHERE  s.cik IN (${ents.map((e) => `'${e.cik}'`).join(", ")})
  AND  n.tag = ANY($1::text[])        -- ranked XBRL tags
  AND  n.ddate BETWEEN '${quarters[0]}' AND '${last}'
  AND  n.qtrs IN (0, 1) AND n.uom = 'USD'
ORDER  BY s.cik, n.ddate;`,
    definitions: [
      {
        tag: required(k.tags[0]),
        definition:
          plan.kind === "debt"
            ? "Noncurrent portion of long-term borrowings at the reporting date."
            : plan.kind === "margins"
              ? "Revenue recognized from contracts with customers, excluding assessed taxes."
              : "Cash on hand and highly liquid investments with original maturities of three months or less.",
      },
      {
        tag: k.altTag,
        definition:
          "Company-specific alternative in the ranked ontology mapping; check comparability with the primary tag.",
      },
      {
        tag: required(k.tags[1]),
        definition:
          plan.kind === "debt"
            ? "Equity attributable to stockholders, used as the leverage denominator."
            : plan.kind === "runway"
              ? "Operating cash flows for the quarter; negative values are cash burn."
              : "Second financial input used in the comparison and calculation.",
      },
    ],
    columns: ["adsh", "cik", "name", "form", "period", "tag", "value_musd"],
    rows: sqlRows,
  };

  const textEv: Evidence = {
    id: txtId,
    kind: "text",
    title:
      plan.kind === "incident"
        ? "8-K Item 1.05 / 8.01 disclosures"
        : `${k.f2.replace("Retrieve ", "")}`,
    source: plan.kind === "incident" ? "8-K" : "TXT",
    latencyMs: ms(key + "rag", 600, 1500),
    passages: ents.map((c, i) => {
      const r = required(rows[i]);
      const year = 2026 + Math.floor(hash(c.ticker + "mat") * 4);
      const highlight =
        plan.kind === "debt"
          ? `senior notes of ${fmtUsd(required(r.values[0]) * 0.18)} mature in ${year}`
          : plan.kind === "runway"
            ? `sufficient to meet our working capital and capital expenditure needs for at least the next 12 months`
            : plan.kind === "margins"
              ? `gross margin was ${fmtPct(required(r.values[2]))}, primarily driven by product mix`
              : `the Company determined the incident did not have a material impact on its operations`;
      const body =
        plan.kind === "debt"
          ? `Note 9 — Borrowings. As of ${last}, ${c.name} had total long-term borrowings of ${fmtUsd(required(r.values[0]))}, consisting primarily of fixed-rate senior unsecured notes and subordinated debt. Of this amount, ${highlight}, with the remainder staggered through 2034. The Company was in compliance with all covenants.`
          : plan.kind === "runway"
            ? `Liquidity and Capital Resources. As of ${last}, ${c.name} had cash and cash equivalents of ${fmtUsd(required(r.values[0]))}. We believe our existing cash, together with cash flows from operations, will be ${highlight}. Our future capital requirements will depend on many factors, including our growth rate.`
            : plan.kind === "margins"
              ? `Results of Operations. Total revenue for ${last} was ${fmtUsd(required(r.values[0]))}. ${c.name}'s ${highlight} and continued pricing discipline, partially offset by higher component costs.`
              : `Item 1.05 Material Cybersecurity Incidents. On a date following the ${last} report, ${c.name} identified unauthorized activity affecting a subset of internal systems. Based on the investigation to date, ${highlight} or financial condition. The investigation is ongoing.`;
      return {
        company: c.name,
        ticker: c.ticker,
        adsh: adsh(c, last),
        form:
          plan.kind === "incident"
            ? ("8-K" as const)
            : last.endsWith("Q4")
              ? ("10-K" as const)
              : ("10-Q" as const),
        filed: filedDate(last),
        section:
          plan.kind === "debt"
            ? "Note 9 — Borrowings"
            : plan.kind === "runway"
              ? "MD&A — Liquidity"
              : plan.kind === "margins"
                ? "MD&A — Results"
                : "Item 1.05",
        text: body,
        highlight,
      };
    }),
  };

  const f3Ev: Evidence =
    plan.kind === "incident"
      ? {
          id: f3Id,
          kind: "web",
          title: "Post-filing news",
          query: `${tickers} news after ${filedDate(last)}`,
          latencyMs: ms(key + "web", 900, 2000),
          results: ents.flatMap((c, i) => [
            {
              title: `${c.name} discloses security incident in 8-K, says no material impact`,
              url: `https://news.example.com/${c.ticker.toLowerCase()}-8k`,
              publisher: "Demo Wire",
              date: filedDate(last),
              snippet: `${c.name} filed a current report describing unauthorized access to internal systems; shares moved ${fmtPct(required(rows[i]).delta, true)} on the day.`,
            },
            {
              title: `Analysts weigh ${c.ticker} disclosure ahead of next quarter`,
              url: `https://markets.example.com/${c.ticker.toLowerCase()}-analysts`,
              publisher: "Example Markets",
              date: filedDate(last),
              snippet: `Analysts said the disclosed incident is unlikely to change full-year guidance.`,
            },
          ]),
        }
      : {
          id: f3Id,
          kind: "python",
          title: k.f3,
          latencyMs: ms(key + "py", 80, 220),
          code:
            plan.kind === "debt"
              ? `import pandas as pd\ndf = pd.DataFrame(sql_rows)\nltd = df.pivot(index="cik", columns="period", values="value_musd")\nequity = fetch("StockholdersEquity")\nd_e = ltd["${last}"] / equity\nyoy = ltd["${last}"] / ltd["${quarters[0]}"] - 1\nresult = pd.DataFrame({"d_e": d_e.round(2), "yoy": yoy.round(3)})`
              : plan.kind === "runway"
                ? `cash = latest("CashAndCashEquivalentsAtCarryingValue")\nburn = -quarterly("NetCashProvidedByUsedInOperatingActivities")\nrunway_months = (cash / burn) * 3\nresult = runway_months.round(1).sort_values()`
                : `rev = quarterly("RevenueFromContractWithCustomerExcludingAssessedTax")\ngp = quarterly("GrossProfit")\ngross_margin = gp["${last}"] / rev["${last}"]\nyoy = rev["${last}"] / rev["${quarters[0]}"] - 1\nresult = {"gm": gross_margin.round(3), "yoy": yoy.round(3)}`,
          variables: rows.flatMap((r) =>
            plan.kind === "debt"
              ? [
                  { name: `ltd[${r.ticker}]`, value: fmtUsd(required(r.values[0])) },
                  { name: `d_e[${r.ticker}]`, value: required(r.values[2]).toFixed(2) },
                ]
              : plan.kind === "runway"
                ? [
                    { name: `cash[${r.ticker}]`, value: fmtUsd(required(r.values[0])) },
                    { name: `burn[${r.ticker}]`, value: fmtUsd(required(r.values[1])) },
                  ]
                : [
                    { name: `rev[${r.ticker}]`, value: fmtUsd(required(r.values[0])) },
                    { name: `gm[${r.ticker}]`, value: fmtPct(required(r.values[2])) },
                  ],
          ),
          result: rows
            .map(
              (r) =>
                `${r.ticker}: ${fmtValue(required(r.values[2]), required(k.columns[2]).format)}`,
            )
            .join("  ·  "),
        };

  // ---- traces
  const hasMemory = ctx.memory.length > 0;
  const preTraces: TraceEvent[] = [];
  if (plan.pronoun) {
    preTraces.push({
      id: "t-resolve",
      kind: "resolve",
      label: `Resolved “${plan.pronoun}” → ${tickers}`,
      detail: `Pronoun resolved from short-term conversation memory (ActiveContext). Period carried over: **${plan.period}**.`,
      latencyMs: 2,
      status: "ok",
    });
  }
  if (hasMemory) {
    preTraces.push({
      id: "t-memory",
      kind: "memory",
      label: `Applied ${ctx.memory.length} saved definition${ctx.memory.length > 1 ? "s" : ""}`,
      detail: ctx.memory.map((x) => `- ${x}`).join("\n"),
      latencyMs: 6,
      status: "ok",
    });
  }

  const nodeWork: ScenarioSpec["nodeWork"] = {
    n1: [
      {
        trace: {
          id: "t-sql",
          kind: "sql",
          label: `SQL · SUB ⋈ NUM · ${sqlRows.length} rows`,
          detail: `Read-only role, statement_timeout 15s. Ontology resolved **${k.concept}** to ranked tags.`,
          latencyMs: sqlLatency,
          status: "ok",
          nodeId: "n1",
          evidenceId: sqlId,
        },
        evidence: sql,
      },
      ...(altUser
        ? [
            {
              trace: {
                id: "t-onto",
                kind: "verify" as const,
                label: `${altUser.ticker} reports ${k.altTag}`,
                detail: `Primary tag missing for ${altUser.name}; mapped through the ontology fallback list. Check comparability.`,
                latencyMs: 14,
                status: "warn" as const,
                nodeId: "n1",
                evidenceId: sqlId,
              },
            },
          ]
        : []),
    ],
    n2: [
      {
        trace: {
          id: "t-rag",
          kind: "rag",
          label: `Hybrid search ${textEv.source} · ${ents.length} chunks`,
          detail: `pgvector + BM25, pre-filtered \`adsh IN (...)\` from fragment f1.`,
          latencyMs: textEv.latencyMs,
          status: "ok",
          nodeId: "n2",
          evidenceId: txtId,
        },
        evidence: textEv,
      },
    ],
    n3: [
      {
        trace: {
          id: "t-f3",
          kind: f3Ev.kind === "web" ? "web" : "python",
          label:
            f3Ev.kind === "web"
              ? `Web search · ${f3Ev.results.length} results after filing date`
              : `Python sandbox · ${k.f3.toLowerCase()}`,
          detail:
            f3Ev.kind === "web"
              ? `Only events after the latest SUB filing date were requested.`
              : `Isolated subprocess, network disabled, 5s timeout.`,
          latencyMs: f3Ev.latencyMs,
          status: "ok",
          nodeId: "n3",
          evidenceId: f3Id,
        },
        evidence: f3Ev,
      },
    ],
    n4: [
      {
        trace: {
          id: "t-verify",
          kind: "verify",
          label: "Citation verification · 3/3 sources matched",
          detail: "Every number in the answer was matched to a source row, passage or calculation.",
          latencyMs: ms(key + "ver", 120, 380),
          status: "ok",
          nodeId: "n4",
        },
      },
    ],
  };

  // ---- narrative
  const by2 = [...rows].sort((a, b) => required(b.values[2]) - required(a.values[2]));
  const top = required(by2[0]);
  const low = required(by2.at(-1));
  const mover = required([...rows].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0]);
  let narrative: string;
  if (plan.kind === "debt") {
    narrative = `Across ${tickers}, ${top.ticker} carries the highest leverage at ${required(top.values[2]).toFixed(2)}x debt-to-equity [3], with long-term debt of ${fmtUsd(required(top.values[0]))} as of ${last} [1]. ${mover.ticker} saw the largest year-over-year change in borrowings at ${fmtPct(mover.delta, true)} [1]. Footnote disclosures show staggered senior note maturities, with ${top.ticker}'s nearest large tranche flagged in Note 9 [2]. ${low.ticker} is the least levered at ${required(low.values[2]).toFixed(2)}x.`;
  } else if (plan.kind === "runway") {
    const shortest = required(by2.at(-1));
    narrative = `${shortest.ticker} has the shortest cash runway at ${required(shortest.values[2]).toFixed(1)} months, holding ${fmtUsd(required(shortest.values[0]))} against a quarterly burn of ${fmtUsd(required(shortest.values[1]))} [1][3]. ${top.ticker} is best covered at ${required(top.values[2]).toFixed(1)} months [3]. All ${ents.length} companies state that existing cash is sufficient for at least the next 12 months [2]. ${mover.ticker} had the largest quarter-over-quarter cash move at ${fmtPct(mover.delta, true)} [1].`;
  } else if (plan.kind === "margins") {
    narrative = `${top.ticker} leads on gross margin at ${fmtPct(required(top.values[2]))} on ${fmtUsd(required(top.values[0]))} of quarterly revenue [1][3], while ${low.ticker} trails at ${fmtPct(required(low.values[2]))} [3]. ${mover.ticker} posted the biggest revenue change year over year at ${fmtPct(mover.delta, true)} [1]. Management attributes margin movement mainly to product mix and pricing [2].`;
  } else {
    narrative = `${ents.length} of ${ents.length} companies filed 8-K disclosures after their ${last} reports [2]. In each case management stated the incident had no material impact on operations [2], and post-filing coverage suggests guidance is unchanged [3]. ${mover.ticker} saw the largest quarter-over-quarter cash move at ${fmtPct(mover.delta, true)}, ending with ${fmtUsd(required(mover.values[0]))} [1].`;
  }

  const response: ResponsePayload = {
    title: k.title(tickers),
    columns: k.columns,
    deltaLabel: k.deltaLabel,
    seriesLabel: k.seriesLabel,
    quarters,
    rows,
    citations: [
      { n: 1, evidenceId: sqlId, label: "SQL · SUB/NUM rows" },
      { n: 2, evidenceId: txtId, label: textEv.title },
      { n: 3, evidenceId: f3Id, label: f3Ev.kind === "web" ? "Web results" : "Python math audit" },
    ],
  };

  return {
    title: k.title(tickers),
    fragments,
    dagNodes,
    preTraces,
    nodeWork,
    response,
    narrative,
    entities: ents,
    periods: [plan.period],
  };
}

/* ---------------- event script ---------------- */

export interface Step {
  ev: SimEvent;
  delay: number;
}

const HIT_LATENCY = 4;

export function* scriptEvents(
  spec: ScenarioSpec,
  cache: Record<string, CacheStatus>,
): Generator<Step> {
  let total = 0;
  yield { ev: { type: "phase", phase: "decomposing" }, delay: 0 };
  yield {
    ev: {
      type: "trace",
      event: {
        id: "t-decompose",
        kind: "decompose",
        label: "Decomposing query",
        detail: "",
        latencyMs: 0,
        status: "running",
      },
    },
    delay: 50,
  };
  yield { ev: { type: "decompose", fragments: spec.fragments }, delay: 700 };
  yield {
    ev: {
      type: "trace",
      event: {
        id: "t-decompose",
        kind: "decompose",
        label: `Decomposed into ${spec.fragments.length} fragments`,
        detail: spec.fragments.map((f) => `- **${f.id}** · ${f.intent} — ${f.text}`).join("\n"),
        latencyMs: 640,
        status: "ok",
      },
    },
    delay: 0,
  };
  total += 640;
  yield { ev: { type: "entities", entities: spec.entities, periods: spec.periods }, delay: 0 };
  for (const t of spec.preTraces) yield { ev: { type: "trace", event: t }, delay: 250 };

  yield { ev: { type: "phase", phase: "memory" }, delay: 200 };
  for (const f of spec.fragments) {
    yield { ev: { type: "cache", fragmentId: f.id, status: cache[f.id] ?? "miss" }, delay: 260 };
  }
  const hits = spec.fragments.filter((f) => cache[f.id] === "hit").length;
  yield {
    ev: {
      type: "trace",
      event: {
        id: "t-cache",
        kind: "cache",
        label: `Semantic cache · ${hits} hit${hits === 1 ? "" : "s"} / ${spec.fragments.length - hits} miss`,
        detail: "Hit requires cosine ≥ 0.94 and an exact entity/period filter match.",
        latencyMs: 38,
        status: "ok",
      },
    },
    delay: 0,
  };
  total += 38;

  yield { ev: { type: "phase", phase: "executing" }, delay: 150 };
  yield { ev: { type: "dag_init", nodes: spec.dagNodes }, delay: 0 };
  for (const wave of computeWaves(spec.dagNodes)) {
    for (const n of wave)
      yield { ev: { type: "dag_node", nodeId: n.id, state: "running" }, delay: 0 };
    let waveMax = 0;
    const work = wave.flatMap((n) =>
      (spec.nodeWork[n.id] ?? []).map((w) => {
        const frag = n.fragmentId;
        const hit = frag !== undefined && cache[frag] === "hit";
        const trace: TraceEvent = hit
          ? {
              ...w.trace,
              kind: "cache",
              status: "ok",
              latencyMs: HIT_LATENCY,
              label: `Cache hit · ${w.trace.label}`,
              detail: `Served from semantic cache instead of re-running.\n\n${w.trace.detail}`,
            }
          : w.trace;
        return { trace, evidence: w.evidence };
      }),
    );
    for (const w of work)
      yield { ev: { type: "trace", event: { ...w.trace, status: "running" } }, delay: 60 };
    for (const w of work) {
      waveMax = Math.max(waveMax, w.trace.latencyMs);
      const d = Math.min(Math.max(w.trace.latencyMs / 2.5, 120), 1300);
      if (w.evidence) yield { ev: { type: "evidence", evidence: w.evidence }, delay: d };
      yield { ev: { type: "trace", event: w.trace }, delay: w.evidence ? 0 : d };
    }
    total += waveMax;
    for (const n of wave) {
      if (n.id === "n4") continue;
      yield { ev: { type: "dag_node", nodeId: n.id, state: "done" }, delay: 0 };
    }
    if (wave.some((n) => n.id === "n4")) {
      yield { ev: { type: "response", response: spec.response }, delay: 0 };
      yield { ev: { type: "phase", phase: "streaming" }, delay: 0 };
      const tokens = spec.narrative.match(/\S+\s*/g) ?? [];
      for (const t of tokens) yield { ev: { type: "token", text: t }, delay: 28 };
      yield { ev: { type: "phase", phase: "verifying" }, delay: 0 };
      yield { ev: { type: "citation_verified" }, delay: 500 };
      yield { ev: { type: "dag_node", nodeId: "n4", state: "done" }, delay: 0 };
    }
  }
  yield { ev: { type: "final", totalMs: total + 420 }, delay: 0 };
}

/** Builds a finished message synchronously (used for seeded threads). */
export function materialize(
  id: string,
  spec: ScenarioSpec,
  cache: Record<string, CacheStatus>,
): AssistantMessage {
  let m = emptyAssistant(id);
  for (const s of scriptEvents(spec, cache)) m = applyEvent(m, s.ev);
  return m;
}
