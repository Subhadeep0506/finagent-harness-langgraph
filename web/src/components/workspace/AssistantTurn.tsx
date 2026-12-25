import { ChevronDown, ChevronRight, ClipboardCheck, Lock, Sparkles, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { resolveEvidenceForCitation } from "@/lib/api/adapter";
import { fmtUsd, fmtValue } from "@/lib/sim/engine";
import type { AssistantMessage, Phase } from "@/lib/sim/types";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

import { Delta, INTENT_LABEL, KindIcon, Pill, StatusIcon, fmtMs } from "./bits";
import { LiveChart } from "./LiveChart";
import { MarkdownContent } from "./MarkdownContent";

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

export function AssistantTurn({
  m,
  threadId,
  onFollowUp,
}: {
  m: AssistantMessage;
  threadId: string;
  onFollowUp?: ((question: string) => void) | undefined;
}) {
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
      {(m.text || m.response) && <ResponseCard m={m} threadId={threadId} onFollowUp={onFollowUp} />}
      {m.phase === "stopped" && !m.text && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Square className="size-3.5" />
          Run stopped before an answer was written.
        </p>
      )}
    </div>
  );
}

function TraceAccordion({
  m,
  open,
  onToggle,
  live,
}: {
  m: AssistantMessage;
  open: boolean;
  onToggle: () => void;
  live: boolean;
}) {
  const openEvidence = useStore((s) => s.openEvidence);
  const drawer = useStore((s) => s.drawer);
  const hits = Object.values(m.cache).filter((c) => c === "hit").length;
  const warns = m.trace.filter((t) => t.status === "warn").length;
  const [showAll, setShowAll] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);
  const isCapped = !showAll && m.trace.length > 5;

  useEffect(() => {
    if (live && listRef.current) {
      listRef.current.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
    }
  }, [live, m.trace.length, open]);

  return (
    <div className="rounded-xl border border-border bg-card">
      <Button
        variant="plain"
        size="plain"
        onClick={onToggle}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
        aria-expanded={open}
      >
        {open ? (
          <ChevronDown className="size-4 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-4 text-muted-foreground" />
        )}
        <span className="text-[13px] font-medium">Execution trace</span>
        <Pill tone={live ? "brand" : m.phase === "stopped" ? "neg" : "slate"}>
          {live && <span className="size-1.5 animate-pulse rounded-full bg-brand" />}
          {PHASE_LABEL[m.phase]}
        </Pill>
        <span className="ml-auto flex items-center gap-1.5">
          {m.trace.length > 0 && <Pill>{m.trace.length} steps</Pill>}
          {hits > 0 && <Pill tone="hit">{hits} cached</Pill>}
          {warns > 0 && (
            <Pill tone="amber">
              {warns} warning{warns > 1 ? "s" : ""}
            </Pill>
          )}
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
                    <Pill tone="slate">
                      Fragment {i + 1}: {INTENT_LABEL[f.intent]}
                    </Pill>
                    {c === "hit" && <Pill tone="hit">Cache Hit</Pill>}
                    {c === "miss" && <Pill tone="amber">Cache Miss → Querying DB</Pill>}
                  </span>
                );
              })}
            </div>
          )}
          {m.dagNodes.length > 0 && <DagBar m={m} />}
          <div className="space-y-1.5">
            <ol
              ref={listRef}
              className={cn(
                "space-y-0.5",
                isCapped && "max-h-[172px] overflow-y-auto scroll-smooth",
              )}
              style={
                isCapped
                  ? {
                    maskImage: "linear-gradient(to bottom, transparent 0%, black 32%, black 100%)",
                    WebkitMaskImage:
                      "linear-gradient(to bottom, transparent 0%, black 32%, black 100%)",
                  }
                  : undefined
              }
            >
              {m.trace.map((t) => {
                const selected = drawer.open && drawer.traceId === t.id && drawer.messageId === m.id;
                return (
                  <li key={t.id}>
                    <Button
                      variant="plain"
                      size="plain"
                      onClick={() =>
                        openEvidence({
                          evidenceId: t.evidenceId ?? null,
                          traceId: t.id,
                          messageId: m.id,
                        })
                      }
                      className={cn(
                        "grid w-full grid-cols-[16px_16px_minmax(0,1fr)_auto_auto] items-center gap-2 rounded px-1.5 py-1 text-left text-[12.5px] hover:bg-accent",
                        selected && "bg-accent ring-1 ring-brand/50",
                      )}
                    >
                      <StatusIcon status={t.status} />
                      <KindIcon kind={t.kind} className="text-muted-foreground" />
                      <span
                        className={cn(
                          "truncate",
                          t.status === "warn" && "text-warn",
                          t.status === "error" && "text-negative",
                        )}
                      >
                        {t.label}
                      </span>
                      <span
                        className={cn(
                          "font-mono text-[10px] uppercase tracking-wide",
                          t.status === "running" && "text-brand",
                          t.status === "ok" && "text-hit",
                          t.status === "warn" && "text-warn",
                          t.status === "error" && "text-negative",
                        )}
                      >
                        {t.rawStatus ??
                          (t.status === "running"
                            ? "started"
                            : t.status === "error"
                              ? "failed"
                              : t.status === "warn"
                                ? "waiting"
                                : "done")}
                      </span>
                      <span className="tnum min-w-11 text-right font-mono text-[11px] text-muted-foreground">
                        {t.status === "running" ? "…" : t.latencyMs ? fmtMs(t.latencyMs) : ""}
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ol>
            {m.trace.length > 5 && (
              <div className="flex justify-center pt-0.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAll((v) => !v)}
                  className="h-6 gap-1 rounded-full px-3 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  {showAll ? (
                    <>
                      <ChevronRight className="size-3 -rotate-90" />
                      Show less
                    </>
                  ) : (
                    <>
                      <ChevronDown className="size-3" />
                      Show all {m.trace.length} steps
                    </>
                  )}
                </Button>
              </div>
            )}
          </div>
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
    <div
      className="flex items-center gap-2 overflow-x-auto rounded bg-surface px-2 py-2"
      aria-label="DAG progress"
    >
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

function ResponseCard({
  m,
  threadId,
  onFollowUp,
}: {
  m: AssistantMessage;
  threadId: string;
  onFollowUp?: ((question: string) => void) | undefined;
}) {
  const openEvidence = useStore((s) => s.openEvidence);
  const logApprovals = useStore((s) => s.logApprovals);
  const [selected, setSelected] = useState<string[]>([]);
  const r = m.response;
  const streaming = m.phase === "streaming";
  const liveCitations = m.liveCitations ?? [];
  const followUps = m.followUps ?? [];

  const renderCitation = (n: number, key: string) => {
    const cite = r?.citations.find((c) => c.n === n);
    const liveCite = liveCitations.find((c) => c.id === n) ?? liveCitations[n - 1];
    const locked = r ? !m.citationsVerified : false;
    const title = cite?.label ?? liveCite?.label;
    return (
      <Button
        variant="plain"
        size="plain"
        key={key}
        disabled={locked || (!cite && !liveCite && m.evidence.length === 0)}
        onClick={() => {
          if (cite) {
            openEvidence({ evidenceId: cite.evidenceId, messageId: m.id });
            return;
          }
          const resolved = resolveEvidenceForCitation(liveCite, n, m.evidence);
          if (resolved.evidenceId) {
            openEvidence({
              evidenceId: resolved.evidenceId,
              messageId: m.id,
              tab: resolved.tab,
            });
          } else if (liveCite?.url) {
            window.open(liveCite.url, "_blank", "noreferrer");
          }
        }}
        title={locked ? "Locked until sources are verified" : title}
        aria-label={`Citation ${n}${title ? `: ${title}` : ""}`}
        className={cn(
          "mx-0.5 inline-flex h-[18px] min-w-[20px] items-center justify-center gap-0.5 rounded border px-1 align-[2px] font-mono text-[10.5px] transition-colors",
          locked
            ? "cursor-not-allowed border-border text-muted-foreground"
            : "border-brand/60 bg-brand/15 text-foreground hover:bg-brand/30",
        )}
      >
        {locked && <Lock className="size-2.5" />}
        {n}
      </Button>
    );
  };

  return (
    <article className="rounded-xl border border-border bg-card">
      {r && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <h3 className="text-sm font-semibold">{r.title}</h3>
          <div className="flex items-center gap-1.5">
            {m.citationsVerified ? (
              <Pill tone="hit">SQL Verified</Pill>
            ) : (
              <Pill tone="amber">
                <Lock className="size-2.5" />
                Verifying citations
              </Pill>
            )}
            {r.citations.some((c) => c.label.includes("8-K")) && (
              <Pill tone="amber">8-K Incident</Pill>
            )}
          </div>
        </header>
      )}
      <div className="px-4 py-3">
        <MarkdownContent text={m.text} renderCitation={renderCitation} />
        {streaming && (
          <span className="animate-caret ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 bg-brand" />
        )}
      </div>
      {!r && m.chartPayload && <LiveChart payload={m.chartPayload} />}

      {r && (
        <>
          <div className="overflow-x-auto px-4 pb-3">
            <table className="tnum w-full border-collapse font-mono text-[12.5px]">
              <thead>
                <tr className="border-b border-border text-left text-[11px] font-normal text-muted-foreground">
                  <th className="w-8 py-1.5">
                    <span className="sr-only">Select</span>
                  </th>
                  <th className="py-1.5 font-normal">Company</th>
                  {r.columns.map((c) => (
                    <th key={c.label} className="py-1.5 text-right font-normal">
                      {c.label}
                    </th>
                  ))}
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
                          onCheckedChange={(v) =>
                            setSelected((s) => (v ? [...s, row.id] : s.filter((x) => x !== row.id)))
                          }
                        />
                      </td>
                      <td className="py-1.5">
                        <span className="font-semibold text-brand">{row.ticker}</span>
                        <span
                          className="ml-2 inline-block max-w-32 truncate align-bottom font-sans text-[12px] text-muted-foreground"
                          title={row.name}
                        >
                          {row.name}
                        </span>
                        {logged && (
                          <ClipboardCheck
                            className="ml-1.5 inline size-3.5 text-hit"
                            aria-label="Approved"
                          />
                        )}
                      </td>
                      {row.values.map((v, i) => (
                        <td key={i} className="py-1.5 text-right">
                          {r.columns[i]?.label === "8-K filings"
                            ? v
                            : fmtValue(v, r.columns[i]?.format ?? "usd")}
                        </td>
                      ))}
                      <td className="py-1.5 text-right">
                        <Delta value={row.delta} />
                      </td>
                      <td className="py-1.5 pl-4">
                        <Sparkline data={row.series} up={row.delta >= 0} />
                      </td>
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
              onClick={() => {
                logApprovals(threadId, m.id, selected);
                setSelected([]);
              }}
              className="gap-1.5"
            >
              <ClipboardCheck className="size-4" />
              Approve & log selected{selected.length ? ` (${selected.length})` : ""}
            </Button>
            <div className="flex flex-wrap gap-1">
              {r.citations.map((c) => (
                <Button
                  variant="plain"
                  size="plain"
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
                <summary className="cursor-pointer text-muted-foreground">
                  Approval log · {m.approvalLog.length} entr{m.approvalLog.length > 1 ? "ies" : "y"}
                </summary>
                <ul className="mt-1 space-y-0.5 font-mono text-[11px]">
                  {m.approvalLog.map((a, i) => (
                    <li key={i} className="tnum text-muted-foreground">
                      <span className="text-hit">✓</span> {a.label} ·{" "}
                      {new Date(a.at).toLocaleString()}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </footer>
        </>
      )}
      {!r && (liveCitations.length > 0 || m.evidence.length > 0 || followUps.length > 0) && (
        <footer className="space-y-2.5 border-t border-border px-4 py-2.5">
          {(liveCitations.length > 0 || m.evidence.length > 0) && (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {m.evidence.map((ev) => (
                <Button
                  variant="plain"
                  size="plain"
                  key={ev.id}
                  title={ev.title}
                  onClick={() => openEvidence({ evidenceId: ev.id, messageId: m.id })}
                  className="max-w-full min-w-0 truncate rounded border border-border bg-surface px-2 py-1 text-left font-mono text-[10.5px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <span className="truncate">
                    {ev.kind.toUpperCase()} · {ev.title}
                  </span>
                </Button>
              ))}
              {liveCitations.map((c, idx) => {
                const n = c.id ?? idx + 1;
                const resolved = resolveEvidenceForCitation(c, n, m.evidence);
                return (
                  <Button
                    variant="plain"
                    size="plain"
                    key={`${n}-${idx}`}
                    title={c.label}
                    onClick={() => {
                      if (resolved.evidenceId) {
                        openEvidence({
                          evidenceId: resolved.evidenceId,
                          messageId: m.id,
                          tab: resolved.tab,
                        });
                      } else if (c.url) {
                        window.open(c.url, "_blank", "noreferrer");
                      }
                    }}
                    className="max-w-full min-w-0 truncate rounded border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    [{n}] {c.label}
                  </Button>
                );
              })}
            </div>
          )}
          {followUps.length > 0 && onFollowUp && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-2">
                <span className="h-px flex-1 bg-border/70" />
                <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  <Sparkles className="size-3 text-brand" />
                  Suggested follow-ups
                </span>
                <span className="h-px flex-1 bg-border/70" />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {followUps.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => onFollowUp(q)}
                    className="group inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-brand/35 bg-gradient-to-r from-brand/12 via-card/80 to-hit/12 px-2.5 py-1.5 text-left text-[11.5px] font-normal text-foreground transition hover:border-brand/70 hover:from-brand/20 hover:to-hit/20"
                  >
                    <Sparkles className="size-3.5 shrink-0 text-brand transition group-hover:scale-110" />
                    <span>{q}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </footer>
      )}
      {m.usage && m.usage.total_tokens > 0 && (
        <div
          className="flex flex-wrap items-center justify-end gap-2 border-t border-border/50 bg-surface/35 px-4 py-1.5 font-mono text-[10.5px] text-muted-foreground"
          title={
            m.usage.by_model
              ? Object.entries(m.usage.by_model)
                .map(
                  ([model, u]) =>
                    `${model}: ${u.total_tokens.toLocaleString()} tok ($${u.estimated_cost_usd.toFixed(4)}, ${u.calls} call${u.calls === 1 ? "" : "s"})`,
                )
                .join("\n")
              : undefined
          }
        >
          <span>{m.usage.total_tokens.toLocaleString()} tok</span>
          {(m.usage.input_tokens > 0 || m.usage.output_tokens > 0) && (
            <span className="opacity-80">
              ({m.usage.input_tokens.toLocaleString()} in · {m.usage.output_tokens.toLocaleString()}{" "}
              out
              {m.usage.thinking_tokens
                ? ` · ${m.usage.thinking_tokens.toLocaleString()} think`
                : ""}
              )
            </span>
          )}
          {m.usage.estimated_cost_usd > 0 && (
            <span className="font-medium text-foreground">
              ${m.usage.estimated_cost_usd.toFixed(m.usage.estimated_cost_usd < 0.01 ? 5 : 4)}
            </span>
          )}
        </div>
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
      <Line
        type="monotone"
        dataKey="v"
        dot={false}
        strokeWidth={1.5}
        stroke={up ? "var(--positive)" : "var(--negative)"}
        isAnimationActive={false}
      />
    </LineChart>
  );
}

function TrendChart({ m }: { m: AssistantMessage }) {
  const r = m.response;
  const [mode, setMode] = useState<"bar" | "line">("bar");
  if (!r) return null;
  const data = r.quarters.map((q, i) => ({
    q,
    ...Object.fromEntries(r.rows.map((row) => [row.ticker, row.series[i] ?? 0])),
  }));
  const colors = [
    "var(--chart-1)",
    "var(--chart-2)",
    "var(--chart-3)",
    "var(--chart-4)",
    "var(--chart-5)",
  ];
  const common = [
    <CartesianGrid key="grid" stroke="var(--border)" strokeDasharray="2 4" vertical={false} />,
    <XAxis
      key="x"
      dataKey="q"
      tick={{ fill: "var(--muted-foreground)", fontSize: 11, fontFamily: "var(--font-mono)" }}
      axisLine={false}
      tickLine={false}
    />,
    <YAxis
      key="y"
      tickFormatter={(v: number) => fmtUsd(v)}
      width={56}
      tick={{ fill: "var(--muted-foreground)", fontSize: 11, fontFamily: "var(--font-mono)" }}
      axisLine={false}
      tickLine={false}
    />,
    <RTooltip
      key="tooltip"
      formatter={(v: number) => fmtUsd(v)}
      contentStyle={{
        background: "var(--popover)",
        border: "1px solid var(--border)",
        borderRadius: 6,
        fontSize: 12,
        fontFamily: "var(--font-mono)",
      }}
      labelStyle={{ color: "var(--foreground)" }}
      cursor={{ fill: "var(--accent)" }}
    />,
    <Legend key="legend" wrapperStyle={{ fontSize: 11, fontFamily: "var(--font-mono)" }} />,
  ];
  return (
    <div className="px-4 pb-3">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[11px] text-muted-foreground">{r.seriesLabel}</span>
        <div className="flex gap-1">
          {(["bar", "line"] as const).map((k) => (
            <Button
              variant="plain"
              size="plain"
              key={k}
              onClick={() => setMode(k)}
              className={cn(
                "rounded px-1.5 py-0.5 font-mono text-[10.5px] capitalize",
                mode === k
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {k}
            </Button>
          ))}
        </div>
      </div>
      <div className="h-44">
        <ResponsiveContainer width="100%" height="100%">
          {mode === "bar" ? (
            <BarChart data={data}>
              {common}
              {r.rows.map((row, i) => (
                <Bar
                  key={row.ticker}
                  dataKey={row.ticker}
                  fill={colors[i % 5]}
                  radius={[2, 2, 0, 0]}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          ) : (
            <LineChart data={data}>
              {common}
              {r.rows.map((row, i) => (
                <Line
                  key={row.ticker}
                  dataKey={row.ticker}
                  stroke={colors[i % 5]}
                  strokeWidth={2}
                  dot={{ r: 2 }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}
