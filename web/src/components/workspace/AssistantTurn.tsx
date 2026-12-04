import { ChevronDown, ChevronRight, ClipboardCheck, Lock, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { fmtUsd, fmtValue } from "@/lib/sim/engine";
import type { AssistantMessage, Phase } from "@/lib/sim/types";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

import { Delta, INTENT_LABEL, KindIcon, Pill, StatusIcon, fmtMs } from "./bits";

const PHASE_LABEL: Record<Phase, string> = {
  decomposing: "Decomposing",
  awaiting_input: "Waiting for your input",
  memory: "Memory check",
  executing: "Executing DAG",
  streaming: "Writing answer",
  verifying: "Verifying sources",
  done: "Answered",
  stopped: "Stopped",
};

export function AssistantTurn({ m, threadId }: { m: AssistantMessage; threadId: string }) {
  const live = m.phase !== "done" && m.phase !== "stopped";
  const [open, setOpen] = useState(live);
  const wasLive = useRef(live);
  useEffect(() => {
    if (live) setOpen(true);
    else if (wasLive.current) setOpen(false);
    wasLive.current = live;
  }, [live]);

  return (
    <div className="space-y-3">
      <TraceAccordion m={m} open={open} onToggle={() => setOpen((o) => !o)} live={live} />
      {(m.text || m.response) && <ResponseCard m={m} threadId={threadId} />}
      {m.phase === "stopped" && !m.text && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Square className="size-3.5" />Run stopped before an answer was written.</p>
      )}
    </div>
  );
}

function TraceAccordion({ m, open, onToggle, live }: { m: AssistantMessage; open: boolean; onToggle: () => void; live: boolean }) {
  const openEvidence = useStore((s) => s.openEvidence);
  const drawer = useStore((s) => s.drawer);
  const hits = Object.values(m.cache).filter((c) => c === "hit").length;
  const warns = m.trace.filter((t) => t.status === "warn").length;

  return (
    <div className="rounded-md border border-border bg-card">
      <Button variant="plain" size="plain" onClick={onToggle} className="flex w-full items-center gap-2 px-3 py-2 text-left" aria-expanded={open}>
        {open ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
        <span className="text-[13px] font-medium">Execution trace</span>
        <Pill tone={live ? "brand" : m.phase === "stopped" ? "neg" : "slate"}>
          {live && <span className="size-1.5 animate-pulse rounded-full bg-brand" />}
          {PHASE_LABEL[m.phase]}
        </Pill>
        <span className="ml-auto flex items-center gap-1.5">
          {m.trace.length > 0 && <Pill>{m.trace.length} steps</Pill>}
          {hits > 0 && <Pill tone="hit">{hits} cached</Pill>}
          {warns > 0 && <Pill tone="amber">{warns} warning{warns > 1 ? "s" : ""}</Pill>}
          {m.totalMs > 0 && <Pill>{fmtMs(m.totalMs)}</Pill>}
        </span>
      </Button>

      {open && (
        <div className="space-y-3 border-t border-border px-3 py-3">
          {m.fragments.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] text-muted-foreground">Fragments</span>
              {m.fragments.map((f, i) => {
                const c = m.cache[f.id];
                return (
                  <span key={f.id} className="inline-flex items-center gap-1" title={f.text}>
                    <Pill tone="slate">Fragment {i + 1}: {INTENT_LABEL[f.intent]}</Pill>
                    {c === "hit" && <Pill tone="hit">Cache Hit</Pill>}
                    {c === "miss" && <Pill tone="amber">Cache Miss → Querying DB</Pill>}
                  </span>
                );
              })}
            </div>
          )}
          {m.dagNodes.length > 0 && <DagBar m={m} />}
          <ol className="space-y-0.5">
            {m.trace.map((t) => {
              const selected = drawer.open && drawer.traceId === t.id && drawer.messageId === m.id;
              return (
                <li key={t.id}>
                  <Button variant="plain" size="plain"
                    onClick={() => openEvidence({ evidenceId: t.evidenceId ?? null, traceId: t.id, messageId: m.id })}
                    className={cn("grid w-full grid-cols-[16px_16px_minmax(0,1fr)_auto] items-center gap-2 rounded px-1.5 py-1 text-left text-[12.5px] hover:bg-accent", selected && "bg-accent ring-1 ring-brand/50")}
                  >
                    <StatusIcon status={t.status} />
                    <KindIcon kind={t.kind} className="text-muted-foreground" />
                    <span className={cn("truncate", t.status === "warn" && "text-warn")}>{t.label}</span>
                    <span className="tnum font-mono text-[11px] text-muted-foreground">{t.status === "running" ? "…" : t.latencyMs ? fmtMs(t.latencyMs) : ""}</span>
                  </Button>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}

function DagBar({ m }: { m: AssistantMessage }) {
  // Lay out as waves: n1 → (n2 + n3) → n4
  const byId = Object.fromEntries(m.dagNodes.map((n) => [n.id, n]));
  const waves: string[][] = [["n1"], ["n2", "n3"], ["n4"]];
  return (
    <div className="flex items-center gap-2 overflow-x-auto rounded bg-surface px-2 py-2" aria-label="DAG progress">
      {waves.map((w, wi) => (
        <div key={wi} className="contents">
          {wi > 0 && <span className="font-mono text-xs text-muted-foreground">──▶</span>}
          <div className="flex flex-col gap-1">
            {w.map((id, i) => {
              const n = byId[id];
              if (!n) return null;
              const st = m.dag[id] ?? "pending";
              return (
                <span key={id} className="flex items-center gap-1">
                  {i > 0 && <span className="sr-only">and</span>}
                  <span
                    className={cn(
                      "whitespace-nowrap rounded border px-2 py-0.5 font-mono text-[11px]",
                      st === "pending" && "border-border text-muted-foreground",
                      st === "running" && "animate-node border-brand bg-brand/15 text-foreground",
                      st === "done" && "border-hit/50 bg-hit/10 text-hit",
                    )}
                  >
                    [{m.dagNodes.indexOf(n) + 1}. {n.label}]
                  </span>
                </span>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function ResponseCard({ m, threadId }: { m: AssistantMessage; threadId: string }) {
  const openEvidence = useStore((s) => s.openEvidence);
  const logApprovals = useStore((s) => s.logApprovals);
  const [selected, setSelected] = useState<string[]>([]);
  const r = m.response;
  const streaming = m.phase === "streaming";

  const parts = m.text.split(/(\[\d+\])/g);
  return (
    <article className="rounded-md border border-border bg-card">
      {r && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <h3 className="text-sm font-semibold">{r.title}</h3>
          <div className="flex items-center gap-1.5">
            {m.citationsVerified ? <Pill tone="hit">SQL Verified</Pill> : <Pill tone="amber"><Lock className="size-2.5" />Verifying citations</Pill>}
            {r.citations.some((c) => c.label.includes("8-K")) && <Pill tone="amber">8-K Incident</Pill>}
            <Pill>Demo data</Pill>
          </div>
        </header>
      )}
      <div className="px-4 py-3 text-[14.5px] leading-relaxed">
        {parts.map((p, i) => {
          const cm = p.match(/^\[(\d+)\]$/);
          if (!cm) return <span key={i}>{p}</span>;
          const n = Number(cm[1]);
          const cite = r?.citations.find((c) => c.n === n);
          const locked = !m.citationsVerified;
          return (
            <Button variant="plain" size="plain"
              key={i}
              disabled={locked || !cite}
              onClick={() => cite && openEvidence({ evidenceId: cite.evidenceId, messageId: m.id })}
              title={locked ? "Locked until sources are verified" : cite?.label}
              aria-label={`Citation ${n}${cite ? `: ${cite.label}` : ""}`}
              className={cn(
                "mx-0.5 inline-flex h-[18px] min-w-[20px] items-center justify-center gap-0.5 rounded border px-1 align-[2px] font-mono text-[10.5px] transition-colors",
                locked ? "cursor-not-allowed border-border text-muted-foreground" : "border-brand/60 bg-brand/15 text-foreground hover:bg-brand/30",
              )}
            >
              {locked && <Lock className="size-2.5" />}{n}
            </Button>
          );
        })}
        {streaming && <span className="animate-caret ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 bg-brand" />}
      </div>

      {r && (
        <>
          <div className="overflow-x-auto px-4 pb-3">
            <table className="tnum w-full border-collapse font-mono text-[12.5px]">
              <thead>
                <tr className="border-b border-border text-left text-[11px] font-normal text-muted-foreground">
                  <th className="w-8 py-1.5"><span className="sr-only">Select</span></th>
                  <th className="py-1.5 font-normal">Company</th>
                  {r.columns.map((c) => <th key={c.label} className="py-1.5 text-right font-normal">{c.label}</th>)}
                  <th className="py-1.5 text-right font-normal">{r.deltaLabel}</th>
                  <th className="py-1.5 pl-4 font-normal">{r.seriesLabel}</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.map((row) => {
                  const logged = m.approvalLog.some((a) => a.rowId === row.id);
                  return (
                    <tr key={row.id} className="border-b border-border/60 last:border-0">
                      <td className="py-1.5">
                        <Checkbox
                          aria-label={`Select ${row.ticker}`}
                          checked={selected.includes(row.id)}
                          onCheckedChange={(v) => setSelected((s) => (v ? [...s, row.id] : s.filter((x) => x !== row.id)))}
                        />
                      </td>
                      <td className="py-1.5">
                        <span className="font-semibold text-brand">{row.ticker}</span>
                        <span className="ml-2 inline-block max-w-32 truncate align-bottom font-sans text-[12px] text-muted-foreground" title={row.name}>{row.name}</span>
                        {logged && <ClipboardCheck className="ml-1.5 inline size-3.5 text-hit" aria-label="Approved" />}
                      </td>
                      {row.values.map((v, i) => (
                        <td key={i} className="py-1.5 text-right">{r.columns[i]?.label === "8-K filings" ? v : fmtValue(v, r.columns[i]?.format ?? "usd")}</td>
                      ))}
                      <td className="py-1.5 text-right"><Delta value={row.delta} /></td>
                      <td className="py-1.5 pl-4"><Sparkline data={row.series} up={row.delta >= 0} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <TrendChart m={m} />
          <footer className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-2.5">
            <Button
              size="sm"
              variant="outline"
              disabled={!selected.length || !m.citationsVerified}
              onClick={() => { logApprovals(threadId, m.id, selected); setSelected([]); }}
              className="gap-1.5"
            >
              <ClipboardCheck className="size-4" />Approve & log selected{selected.length ? ` (${selected.length})` : ""}
            </Button>
            <div className="flex flex-wrap gap-1">
              {r.citations.map((c) => (
                <Button variant="plain" size="plain"
                  key={c.n}
                  disabled={!m.citationsVerified}
                  onClick={() => openEvidence({ evidenceId: c.evidenceId, messageId: m.id })}
                  className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                >
                  [{c.n}] {c.label}
                </Button>
              ))}
            </div>
            {m.approvalLog.length > 0 && (
              <details className="w-full text-[12px]">
                <summary className="cursor-pointer text-muted-foreground">Approval log · {m.approvalLog.length} entr{m.approvalLog.length > 1 ? "ies" : "y"}</summary>
                <ul className="mt-1 space-y-0.5 font-mono text-[11px]">
                  {m.approvalLog.map((a, i) => (
                    <li key={i} className="tnum text-muted-foreground"><span className="text-hit">✓</span> {a.label} · {new Date(a.at).toLocaleString()}</li>
                  ))}
                </ul>
              </details>
            )}
          </footer>
        </>
      )}
    </article>
  );
}

function Sparkline({ data, up }: { data: number[]; up: boolean }) {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const pts = data.map((v, i) => ({ i, v }));
  if (!hydrated) return <div className="h-6 w-[88px]" />;
  return (
    <LineChart width={88} height={24} data={pts}>
      <Line type="monotone" dataKey="v" dot={false} strokeWidth={1.5} stroke={up ? "var(--positive)" : "var(--negative)"} isAnimationActive={false} />
    </LineChart>
  );
}

function TrendChart({ m }: { m: AssistantMessage }) {
  const r = m.response;
  const [mode, setMode] = useState<"bar" | "line">("bar");
  if (!r) return null;
  const data = r.quarters.map((q, i) => ({ q, ...Object.fromEntries(r.rows.map((row) => [row.ticker, row.series[i] ?? 0])) }));
  const colors = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
  const common = [
      <CartesianGrid key="grid" stroke="var(--border)" strokeDasharray="2 4" vertical={false} />,
      <XAxis key="x" dataKey="q" tick={{ fill: "var(--muted-foreground)", fontSize: 11, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />,
      <YAxis key="y" tickFormatter={(v: number) => fmtUsd(v)} width={56} tick={{ fill: "var(--muted-foreground)", fontSize: 11, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />,
      <RTooltip key="tooltip" formatter={(v: number) => fmtUsd(v)} contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12, fontFamily: "var(--font-mono)" }} labelStyle={{ color: "var(--foreground)" }} cursor={{ fill: "var(--accent)" }} />,
      <Legend key="legend" wrapperStyle={{ fontSize: 11, fontFamily: "var(--font-mono)" }} />,
  ];
  return (
    <div className="px-4 pb-3">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[11px] text-muted-foreground">{r.seriesLabel}</span>
        <div className="flex gap-1">
          {(["bar", "line"] as const).map((k) => (
            <Button variant="plain" size="plain" key={k} onClick={() => setMode(k)} className={cn("rounded px-1.5 py-0.5 font-mono text-[10.5px] capitalize", mode === k ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")}>{k}</Button>
          ))}
        </div>
      </div>
      <div className="h-44">
        <ResponsiveContainer width="100%" height="100%">
          {mode === "bar" ? (
            <BarChart data={data}>{common}{r.rows.map((row, i) => <Bar key={row.ticker} dataKey={row.ticker} fill={colors[i % 5]} radius={[2, 2, 0, 0]} isAnimationActive={false} />)}</BarChart>
          ) : (
            <LineChart data={data}>{common}{r.rows.map((row, i) => <Line key={row.ticker} dataKey={row.ticker} stroke={colors[i % 5]} strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />)}</LineChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}
