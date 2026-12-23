import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  BarChart3,
  Bot,
  CheckCircle2,
  ChevronRight,
  Database,
  FileCode2,
  FileText,
  Globe,
  Layers,
  Moon,
  ShieldCheck,
  Sigma,
  Sparkles,
  Sun,
  Terminal,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

type PreviewTab = "result" | "sql" | "ontology" | "python";

interface SampleScenario {
  id: string;
  label: string;
  prompt: React.ReactNode;
  traceTag: string;
  badge: string;
  latency: string;
  rows: { ticker: string; source: string; colA: string; colB: string }[];
  headers: [string, string, string, string];
  sql: string;
  ontologyMetrics: string[];
  ontologyTags: string[];
  pythonCode: string;
  pythonResult: string;
}

const SCENARIOS: SampleScenario[] = [
  {
    id: "margins",
    label: "Gross Margin",
    traceTag: "trace_04 · gross_margin",
    badge: "SQL + PYTHON",
    latency: "184ms",
    prompt: (
      <>
        Compare gross margin for <span className="font-mono text-brand">NVDA</span>,{" "}
        <span className="font-mono text-brand">MSFT</span> and{" "}
        <span className="font-mono text-brand">AAPL</span> FY2025
      </>
    ),
    headers: ["Ticker", "Filing", "Margin", "YoY"],
    rows: [
      { ticker: "NVDA", source: "10-K · NUM", colA: "75.0%", colB: "+2.3pp" },
      { ticker: "MSFT", source: "10-K · NUM", colA: "69.8%", colB: "+0.9pp" },
      { ticker: "AAPL", source: "10-K · NUM", colA: "46.2%", colB: "+1.1pp" },
    ],
    sql: `SELECT sub.name, sub.fy, num.tag, num.value
FROM sub
INNER JOIN num ON sub.adsh = num.adsh
WHERE sub.cik IN (1045810, 789019, 320193)
  AND num.tag IN ('Revenues', 'GrossProfit')
  AND num.qtrs = 4
  AND num.segments IS NULL
  AND num.coreg IS NULL;`,
    ontologyMetrics: ["total_revenue", "gross_profit", "gross_margin"],
    ontologyTags: [
      "Revenues",
      "RevenueFromContractWithCustomerExcludingAssessedTax",
      "GrossProfit",
    ],
    pythonCode: `margin = (gross_profit / revenue) * 100
delta_pp = margin_fy25 - margin_fy24
print(json.dumps({"margin": round(margin, 1)}))`,
    pythonResult: 'exit 0 · {"NVDA": 75.0, "MSFT": 69.8, "AAPL": 46.2}',
  },
  {
    id: "debt",
    label: "Net Debt & FCF",
    traceTag: "trace_09 · balance_sheet",
    badge: "ONTOLOGY + MATH",
    latency: "212ms",
    prompt: (
      <>
        Compute net debt and free cash flow for <span className="font-mono text-brand">JPM</span> &{" "}
        <span className="font-mono text-brand">GS</span>
      </>
    ),
    headers: ["Ticker", "Rule", "Net Debt", "D/E"],
    rows: [
      { ticker: "JPM", source: "qtrs=0 · BS", colA: "$148.2B", colB: "1.18x" },
      { ticker: "GS", source: "qtrs=0 · BS", colA: "$92.4B", colB: "2.04x" },
    ],
    sql: `SELECT sub.cik, sub.form, num.tag, num.qtrs, num.value
FROM sub
INNER JOIN num ON sub.adsh = num.adsh
WHERE sub.cik IN (19617, 886982)
  AND num.tag IN (
    'LongTermDebtNoncurrent', 'DebtCurrent',
    'CashAndCashEquivalentsAtCarryingValue'
  )
  AND num.qtrs = 0 AND num.segments IS NULL;`,
    ontologyMetrics: ["net_debt", "debt_to_equity", "free_cash_flow"],
    ontologyTags: [
      "LongTermDebtNoncurrent",
      "DebtCurrent",
      "CashAndCashEquivalentsAtCarryingValue",
    ],
    pythonCode: `net_debt = (lt_debt + st_debt) - cash
de_ratio = (lt_debt + st_debt) / equity`,
    pythonResult: 'exit 0 · {"net_debt_jpm_b": 148.2, "de_jpm": 1.18}',
  },
  {
    id: "freshness",
    label: "DB + Live Web",
    traceTag: "trace_12 · freshness_gap",
    badge: "SQL + WEB",
    latency: "420ms",
    prompt: (
      <>
        Check <span className="font-mono text-brand">NVDA</span> latest earnings past DB cutoff{" "}
        <span className="font-mono text-hit">2026-09-30</span>
      </>
    ),
    headers: ["Source", "Window", "Status", "Rows"],
    rows: [
      { ticker: "EDGAR", source: "10-Q · local", colA: "≤ Sep 2026", colB: "VERIFIED" },
      { ticker: "WEB", source: "ateve + scrape", colA: "> Sep 2026", colB: "LIVE" },
    ],
    sql: `SELECT sub.form, sub.fy, sub.fp, sub.filed, num.value
FROM sub
INNER JOIN num ON sub.adsh = num.adsh
WHERE sub.cik = 1045810
  AND sub.filed <= '20260930'
ORDER BY sub.filed DESC LIMIT 10;`,
    ontologyMetrics: ["total_revenue", "earnings_release"],
    ontologyTags: ["Revenues", "NetIncomeLoss", "8-K Item 2.02"],
    pythonCode: `gap_days = (today - db_cutoff).days
delta_pct = (web_est / db_rev - 1) * 100`,
    pythonResult: 'exit 0 · {"gap_days": 84, "delta_pct": 14.2}',
  },
];

const PIPELINE_NODES = [
  {
    id: "dissect",
    label: "Dissect",
    role: "Fragment & Dependency Split",
    icon: Layers,
    detail:
      "Splits complex analyst prompts into atomic fragments with priority and dependency edges while preserving temporal freshness cues.",
  },
  {
    id: "cache",
    label: "Cache",
    role: "Semantic Lookup",
    icon: Zap,
    detail:
      "Checks local Qdrant + FastEmbed semantic cache with volatility-aware TTLs and honors Force Refresh overrides.",
  },
  {
    id: "ontology",
    label: "Ontology",
    role: "XBRL & SIC Rules",
    icon: FileCode2,
    detail:
      "Maps plain-English concepts to ranked US-GAAP XBRL tag fallbacks, qtrs period rules, SIC sector ranges, and 8-K item codes.",
  },
  {
    id: "execute",
    label: "SQL · Web · Python",
    role: "Parallel Wave Execution",
    icon: Terminal,
    detail:
      "Runs allowlisted PostgreSQL queries, live web search + scraping, and isolated Daytona Python math sandboxes concurrently in waves.",
  },
  {
    id: "curator",
    label: "Curator",
    role: "Grounded Synthesis",
    icon: Sparkles,
    detail:
      "Synthesizes Markdown prose, verified citations, and 9 dynamic chart types — with deterministic 0-row anti-hallucination guards.",
  },
];

const STATS = [
  { value: "73,377", label: "SEC filings indexed", sub: "10-K, 10-Q, 20-F, 6-K" },
  { value: "9", label: "Dynamic chart types", sub: "Bar, line, composed, waterfall…" },
  { value: "3", label: "HITL approval gates", sub: "Clarify, plan review, execution" },
  { value: "0", label: "Mental math allowed", sub: "Audited Daytona Python sandbox" },
];

const PILLARS = [
  {
    icon: Database,
    title: "Grounded SQL",
    body: "Allowlisted, parameterized queries over SUB, NUM, TAG, and PRE with ontology-enforced qtrs rules.",
  },
  {
    icon: Globe,
    title: "Temporal Web Fusion",
    body: "Automatically detects post-cutoff questions beyond the DB snapshot and routes freshness gaps to live search.",
  },
  {
    icon: ShieldCheck,
    title: "Inspectable Trace",
    body: "Every ontology tag match, SQL row, Python exit code, and citation is inspectable in one slide-over drawer.",
  },
];

const PREVIEW_TABS: { id: PreviewTab; label: string; icon: typeof FileText }[] = [
  { id: "result", label: "Result", icon: BarChart3 },
  { id: "sql", label: "SQL", icon: Database },
  { id: "ontology", label: "Ontology", icon: FileCode2 },
  { id: "python", label: "Python", icon: Sigma },
];

export function LandingPage() {
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);

  const [scenarioIdx, setScenarioIdx] = useState(0);
  const [previewTab, setPreviewTab] = useState<PreviewTab>("result");
  const [activeNodeId, setActiveNodeId] = useState("ontology");
  const containerRef = useRef<HTMLDivElement>(null);

  const scenario = SCENARIOS[scenarioIdx];
  const activeNode = PIPELINE_NODES.find((n) => n.id === activeNodeId) ?? PIPELINE_NODES[0];

  useEffect(() => {
    void useStore.persist.rehydrate();
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el) return;
    el.style.setProperty("--mx", `${e.clientX}px`);
    el.style.setProperty("--my", `${e.clientY}px`);
  };

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      className="relative h-dvh overflow-y-auto bg-background text-foreground"
      style={{ ["--mx" as string]: "65%", ["--my" as string]: "22%" }}
    >
      {/* Layered ambient blur orbs, spotlight, and radial-masked grid */}
      <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
        <div
          className="animate-orb-slow absolute -top-28 right-[4%] h-[520px] w-[520px] rounded-full blur-[90px] opacity-[0.42] dark:opacity-[0.34]"
          style={{ background: "radial-gradient(circle, var(--brand) 0%, transparent 66%)" }}
        />
        <div
          className="animate-orb-delayed absolute bottom-[-120px] left-[2%] h-[480px] w-[480px] rounded-full blur-[95px] opacity-[0.36] dark:opacity-[0.28]"
          style={{ background: "radial-gradient(circle, var(--hit) 0%, transparent 66%)" }}
        />
        <div
          className="animate-orb-reverse absolute top-[44%] left-[42%] h-[420px] w-[420px] rounded-full blur-[100px] opacity-[0.28] dark:opacity-[0.22]"
          style={{ background: "radial-gradient(circle, var(--chart-2) 0%, transparent 68%)" }}
        />
        <div
          className="animate-orb-slow absolute top-[62%] right-[14%] h-[300px] w-[300px] rounded-full blur-[80px] opacity-[0.26] dark:opacity-[0.22]"
          style={{ background: "radial-gradient(circle, var(--brand) 0%, transparent 65%)" }}
        />
        <div
          className="absolute inset-0 opacity-[0.75] transition-opacity duration-300 dark:opacity-[0.65]"
          style={{
            background:
              "radial-gradient(480px circle at var(--mx) var(--my), color-mix(in oklab, var(--brand) 16%, transparent), transparent 62%)",
          }}
        />
      </div>

      {/* Sticky glass header */}
      <header className="sticky top-0 z-30 border-b border-border/50 bg-background/65 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6 sm:px-10">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="grid size-7 shrink-0 place-items-center rounded-md bg-brand font-mono text-sm font-bold text-brand-foreground shadow-sm">
              P
            </span>
            <span className="text-sm font-semibold tracking-tight">Provenance</span>
            <span className="hidden rounded-full border border-border/70 bg-surface/70 px-2 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
              v1.0
            </span>
          </Link>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Toggle theme"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
            <Button
              asChild
              size="sm"
              variant="outline"
              className="gap-1.5 bg-background/60 backdrop-blur-md"
            >
              <Link to="/app">
                Open app
                <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <div className="relative mx-auto max-w-6xl px-6 pb-16 sm:px-10">
        {/* Hero */}
        <section className="grid min-h-[calc(100dvh-10rem)] items-center gap-12 py-12 lg:grid-cols-[1.08fr_0.92fr] lg:py-16">
          <div className="animate-fade-up max-w-xl">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-border/80 bg-surface/70 px-3 py-1 font-mono text-[11px] text-muted-foreground backdrop-blur-md">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-hit opacity-75" />
                <span className="relative inline-flex size-2 rounded-full bg-hit" />
              </span>
              SEC EDGAR · Multi-agent research engine
            </div>

            <h1 className="text-4xl font-semibold tracking-tight text-foreground sm:text-5xl lg:text-[3.5rem] lg:leading-[1.05]">
              Every number{" "}
              <span className="bg-gradient-to-r from-brand via-brand to-hit bg-clip-text text-transparent">
                shows its work.
              </span>
            </h1>

            <p className="mt-5 max-w-md text-[15px] leading-relaxed text-muted-foreground sm:text-base">
              Query SEC filings, live web news, and derived ratios in plain English. Inspect every
              SQL row, XBRL ontology tag, and Daytona Python calculation behind each answer.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button
                asChild
                size="lg"
                className="h-11 gap-2 bg-brand px-5 text-sm font-medium text-brand-foreground shadow-lg shadow-brand/25 transition hover:bg-brand/90"
              >
                <Link to="/app">
                  Launch workspace
                  <ArrowRight className="size-4" />
                </Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="h-11 gap-1.5 bg-surface/50 backdrop-blur-md"
              >
                <a href="#pipeline">
                  <Bot className="size-4 text-brand" />
                  Explore pipeline
                </a>
              </Button>
            </div>
          </div>

          {/* Interactive Glass Trace Preview */}
          <div className="relative">
            <div className="mb-2.5 flex flex-wrap items-center justify-end gap-1.5">
              {SCENARIOS.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setScenarioIdx(idx);
                    setPreviewTab("result");
                  }}
                  className={cn(
                    "cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[10.5px] transition backdrop-blur-md",
                    idx === scenarioIdx
                      ? "border-brand/60 bg-brand/15 text-foreground"
                      : "border-border/70 bg-surface/50 text-muted-foreground hover:border-border hover:text-foreground",
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="glass-card overflow-hidden rounded-2xl border border-border/80 backdrop-blur-2xl backdrop-saturate-150">
              <div className="flex items-center justify-between border-b border-border/70 bg-surface/50 px-4 py-2.5">
                <div className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
                  <span className="size-2 rounded-full bg-positive/90" />
                  {scenario.traceTag}
                </div>
                <span className="inline-flex items-center gap-1 rounded-full border border-hit/40 bg-hit/10 px-2 py-0.5 font-mono text-[10px] text-hit">
                  <Zap className="size-2.5" />
                  {scenario.badge}
                </span>
              </div>

              <div className="space-y-4 p-4">
                <div className="rounded-lg border border-border/80 bg-background/60 px-3 py-2 text-[12.5px] text-foreground backdrop-blur-sm">
                  {scenario.prompt}
                </div>

                {/* Preview tabs */}
                <div className="flex gap-1 rounded-lg border border-border/70 bg-surface/50 p-1">
                  {PREVIEW_TABS.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setPreviewTab(id)}
                      className={cn(
                        "flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1 font-mono text-[10.5px] transition",
                        previewTab === id
                          ? "bg-card text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Icon className="size-3" />
                      {label}
                    </button>
                  ))}
                </div>

                {previewTab === "result" && (
                  <div className="overflow-hidden rounded-lg border border-border/80 bg-background/40">
                    <div className="grid grid-cols-[68px_1fr_80px_76px] gap-2 border-b border-border/70 bg-surface/60 px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      {scenario.headers.map((h, i) => (
                        <span key={h} className={cn(i >= 2 && "text-right")}>
                          {h}
                        </span>
                      ))}
                    </div>
                    <div className="divide-y divide-border/60">
                      {scenario.rows.map((row) => (
                        <div
                          key={row.ticker}
                          className="grid grid-cols-[68px_1fr_80px_76px] items-center gap-2 px-3 py-2.5 font-mono text-[12px]"
                        >
                          <span className="font-semibold text-brand">{row.ticker}</span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            {row.source}
                          </span>
                          <span className="tnum text-right text-foreground">{row.colA}</span>
                          <span className="tnum text-right text-positive">{row.colB}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {previewTab === "sql" && (
                  <pre className="max-h-44 overflow-auto rounded-lg border border-border/80 bg-code/85 p-3 font-mono text-[11px] leading-relaxed text-foreground/90">
                    {scenario.sql}
                  </pre>
                )}

                {previewTab === "ontology" && (
                  <div className="space-y-3 rounded-lg border border-border/80 bg-background/40 p-3">
                    <div>
                      <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                        Matched concepts
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {scenario.ontologyMetrics.map((m) => (
                          <span
                            key={m}
                            className="rounded-full border border-brand/40 bg-brand/10 px-2 py-0.5 font-mono text-[10.5px] text-brand"
                          >
                            {m}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                        Ranked XBRL tags / rules
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {scenario.ontologyTags.map((t) => (
                          <span
                            key={t}
                            className="rounded bg-code px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {previewTab === "python" && (
                  <div className="space-y-2">
                    <pre className="overflow-auto rounded-lg border border-border/80 bg-code/85 p-3 font-mono text-[11px] leading-relaxed text-foreground/90">
                      {scenario.pythonCode}
                    </pre>
                    <div className="rounded-lg border border-hit/35 bg-hit/10 px-3 py-1.5 font-mono text-[10.5px] text-hit">
                      {scenario.pythonResult}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-code/60 px-3 py-2 font-mono text-[10.5px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Sigma className="size-3 text-brand" />
                    Deterministic · auditable
                  </span>
                  <span className="inline-flex items-center gap-1 text-hit">
                    <CheckCircle2 className="size-3" />
                    Verified · {scenario.latency}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Interactive Pipeline Strip */}
        <section id="pipeline" className="scroll-mt-20 py-10">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="font-mono text-[11px] uppercase tracking-wider text-brand">
                Multi-agent DAG
              </div>
              <h2 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
                Inspect every stage before answering.
              </h2>
            </div>
            <span className="font-mono text-[11px] text-muted-foreground">
              Hover or click a stage
            </span>
          </div>

          <div className="glass-card overflow-hidden rounded-2xl border border-border/80 p-5 backdrop-blur-2xl backdrop-saturate-150">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              {PIPELINE_NODES.map((node, i) => {
                const Icon = node.icon;
                const active = node.id === activeNode.id;
                return (
                  <div key={node.id} className="relative min-w-0">
                    <button
                      type="button"
                      onMouseEnter={() => setActiveNodeId(node.id)}
                      onClick={() => setActiveNodeId(node.id)}
                      className={cn(
                        "flex h-full w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left backdrop-blur-md transition",
                        active
                          ? "border-brand/60 bg-brand/15 shadow-sm"
                          : "border-border/70 bg-background/45 hover:border-border hover:bg-surface/60",
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-8 shrink-0 place-items-center rounded-lg border",
                          active
                            ? "border-brand/40 bg-brand/20 text-brand"
                            : "border-border bg-surface/80 text-muted-foreground",
                        )}
                      >
                        <Icon className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-medium text-foreground">
                          {node.label}
                        </span>
                        <span className="block truncate font-mono text-[10px] text-muted-foreground">
                          {node.role}
                        </span>
                      </span>
                    </button>
                    {i < PIPELINE_NODES.length - 1 && (
                      <ChevronRight
                        aria-hidden
                        className="pointer-events-none absolute top-1/2 -right-2.5 z-10 hidden size-3.5 -translate-y-1/2 text-muted-foreground/70 lg:block"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-4 rounded-xl border border-border/60 bg-background/50 px-4 py-3 text-[13px] leading-relaxed text-muted-foreground backdrop-blur-md">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-brand">
                {activeNode.label}:
              </span>{" "}
              {activeNode.detail}
            </div>
          </div>
        </section>

        {/* Stats & Pillars Bento */}
        <section className="py-10">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STATS.map((stat) => (
              <div
                key={stat.label}
                className="glass-card rounded-xl border border-border/80 p-4 backdrop-blur-2xl backdrop-saturate-150 transition hover:-translate-y-0.5 hover:border-brand/40"
              >
                <div className="tnum font-mono text-2xl font-semibold text-foreground">
                  {stat.value}
                </div>
                <div className="mt-1 text-[13px] font-medium text-foreground">{stat.label}</div>
                <div className="mt-0.5 text-[11.5px] text-muted-foreground">{stat.sub}</div>
              </div>
            ))}
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {PILLARS.map(({ icon: Icon, title, body }) => (
              <div
                key={title}
                className="glass-card flex items-start gap-3 rounded-xl border border-border/80 p-5 backdrop-blur-2xl backdrop-saturate-150 transition hover:border-brand/40"
              >
                <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-surface/80 text-brand">
                  <Icon className="size-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-foreground">{title}</div>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">{body}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <footer className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-6 text-[12px] text-muted-foreground">
          <span>Provenance · Verifiable SEC EDGAR financial research</span>
          <Link
            to="/app"
            className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
          >
            Open workspace <ArrowRight className="size-3.5" />
          </Link>
        </footer>
      </div>
    </div>
  );
}
