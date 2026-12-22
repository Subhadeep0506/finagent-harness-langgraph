import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  CheckCircle2,
  Database,
  FileText,
  Moon,
  ShieldCheck,
  Sigma,
  Sun,
  Zap,
} from "lucide-react";
import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { useStore } from "@/lib/store";

const PILLARS = [
  {
    icon: Database,
    title: "Grounded SQL",
    body: "Allowlisted queries over SUB, NUM, TAG, and PRE tables.",
  },
  {
    icon: FileText,
    title: "Footnote RAG",
    body: "Filing context, XBRL disclosures, and recent 8-K catalysts.",
  },
  {
    icon: ShieldCheck,
    title: "Inspectable trace",
    body: "Human-in-the-loop gates and Python math you can audit.",
  },
];

const PREVIEW_ROWS = [
  { ticker: "NVDA", metric: "Gross margin", value: "75.0%", delta: "+2.3pp", source: "10-K · NUM" },
  { ticker: "MSFT", metric: "Gross margin", value: "69.8%", delta: "+0.9pp", source: "10-K · NUM" },
  { ticker: "AAPL", metric: "Gross margin", value: "46.2%", delta: "+1.1pp", source: "10-K · NUM" },
];

export function LandingPage() {
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);

  useEffect(() => {
    void useStore.persist.rehydrate();
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  return (
    <div className="relative h-dvh overflow-y-auto bg-background text-foreground">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute -top-32 right-[8%] h-[420px] w-[420px] rounded-full blur-3xl opacity-[0.12] dark:opacity-[0.10]"
          style={{ background: "radial-gradient(circle, var(--brand), transparent 70%)" }}
        />
        <div
          className="absolute bottom-[-120px] left-[4%] h-[360px] w-[360px] rounded-full blur-3xl opacity-[0.09] dark:opacity-[0.07]"
          style={{ background: "radial-gradient(circle, var(--hit), transparent 70%)" }}
        />
        <div
          className="absolute inset-0 opacity-[0.03] dark:opacity-[0.04]"
          style={{
            backgroundImage:
              "linear-gradient(to right, var(--foreground) 1px, transparent 1px), linear-gradient(to bottom, var(--foreground) 1px, transparent 1px)",
            backgroundSize: "56px 56px",
          }}
        />
      </div>

      <div className="relative mx-auto flex min-h-full max-w-6xl flex-col px-6 py-5 sm:px-10">
        <header className="flex h-12 shrink-0 items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="grid size-7 shrink-0 place-items-center rounded bg-brand font-mono text-sm font-bold text-brand-foreground">
              P
            </span>
            <span className="text-sm font-semibold tracking-tight">Provenance</span>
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
            <Button asChild size="sm" variant="outline" className="gap-1.5">
              <Link to="/app">
                Open app
                <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          </div>
        </header>

        <main className="flex flex-1 flex-col justify-center py-10 lg:py-0">
          <div className="grid items-center gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:gap-12">
            <div className="max-w-xl">
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 font-mono text-[11px] text-muted-foreground">
                <span className="size-1.5 rounded-full bg-hit" />
                SEC EDGAR · Multi-agent research
              </div>

              <h1 className="text-4xl font-semibold tracking-tight text-foreground sm:text-5xl lg:text-[3.4rem] lg:leading-[1.06]">
                Every number <span className="text-brand">shows its work.</span>
              </h1>

              <p className="mt-4 max-w-md text-[15px] leading-relaxed text-muted-foreground sm:text-base">
                Query SEC filings in plain English. Inspect the SQL rows, footnotes, and Python math
                behind every answer.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Button
                  asChild
                  size="lg"
                  className="h-11 gap-2 bg-brand px-5 text-sm font-medium text-brand-foreground shadow-sm hover:bg-brand/90"
                >
                  <Link to="/app">
                    Launch workspace
                    <ArrowRight className="size-4" />
                  </Link>
                </Button>
                <span className="font-mono text-[11.5px] text-muted-foreground">
                  Interactive demo · no sign-in
                </span>
              </div>
            </div>

            <div className="relative">
              <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xl shadow-black/5 dark:shadow-black/30">
                <div className="flex items-center justify-between border-b border-border bg-surface/70 px-4 py-2.5">
                  <div className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
                    <span className="size-2 rounded-full bg-positive/80" />
                    trace_04 · gross_margin
                  </div>
                  <span className="inline-flex items-center gap-1 rounded border border-hit/40 bg-hit/10 px-1.5 py-0.5 font-mono text-[10px] text-hit">
                    <Zap className="size-2.5" />
                    VERIFIED
                  </span>
                </div>

                <div className="space-y-4 p-4">
                  <div className="rounded-lg border border-border bg-background/70 px-3 py-2 text-[12.5px] text-foreground">
                    Compare gross margin for <span className="font-mono text-brand">AAPL</span>,{" "}
                    <span className="font-mono text-brand">MSFT</span> and{" "}
                    <span className="font-mono text-brand">NVDA</span>
                  </div>

                  <div className="overflow-hidden rounded-lg border border-border">
                    <div className="grid grid-cols-[64px_1fr_72px_72px] gap-2 border-b border-border bg-surface/60 px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      <span>Ticker</span>
                      <span>Filing</span>
                      <span className="text-right">Margin</span>
                      <span className="text-right">YoY</span>
                    </div>
                    <div className="divide-y divide-border">
                      {PREVIEW_ROWS.map((row) => (
                        <div
                          key={row.ticker}
                          className="grid grid-cols-[64px_1fr_72px_72px] items-center gap-2 px-3 py-2 font-mono text-[12px]"
                        >
                          <span className="font-semibold text-brand">{row.ticker}</span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            {row.source}
                          </span>
                          <span className="tnum text-right text-foreground">{row.value}</span>
                          <span className="tnum text-right text-positive">{row.delta}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-code/70 px-3 py-2 font-mono text-[10.5px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <Sigma className="size-3 text-brand" />
                      (rev - cogs) / rev
                    </span>
                    <span className="inline-flex items-center gap-1 text-hit">
                      <CheckCircle2 className="size-3" />3 SQL rows · 184ms
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </main>

        <footer className="shrink-0 border-t border-border/80 pt-5 pb-2">
          <div className="grid gap-5 sm:grid-cols-3">
            {PILLARS.map(({ icon: Icon, title, body }) => (
              <div key={title} className="flex items-start gap-2.5">
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-border bg-surface text-brand">
                  <Icon className="size-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-foreground">{title}</div>
                  <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{body}</p>
                </div>
              </div>
            ))}
          </div>
        </footer>
      </div>
    </div>
  );
}
