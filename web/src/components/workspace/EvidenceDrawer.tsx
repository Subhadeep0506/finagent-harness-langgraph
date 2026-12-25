import { ArrowDownUp, Download, ExternalLink, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  Evidence,
  PythonEvidence,
  SqlEvidence,
  TextEvidence,
  WebEvidence,
} from "@/lib/sim/types";
import { type DrawerTab, useActiveThread, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

import { KindIcon, Pill, StatusIcon, fmtMs } from "./bits";
import { MarkdownContent } from "./MarkdownContent";

function kindTab(e: Evidence): DrawerTab {
  return e.kind === "sql" ? "sql" : e.kind === "python" ? "python" : "text";
}

export function EvidenceDrawer() {
  const drawer = useStore((s) => s.drawer);
  const setDrawer = useStore((s) => s.setDrawer);
  const thread = useActiveThread();
  if (!drawer.open || !thread) return null;

  const targetMessage =
    (drawer.messageId
      ? thread.messages.find((m) => m.id === drawer.messageId && m.role === "assistant")
      : undefined) ?? thread.messages.findLast((m) => m.role === "assistant");
  const all =
    targetMessage && targetMessage.role === "assistant"
      ? targetMessage.evidence.map((ev, idx) => ({
        key: `${targetMessage.id}:${idx}:${ev.id}`,
        messageId: targetMessage.id,
        ev,
      }))
      : [];
  const trace =
    targetMessage?.role === "assistant"
      ? targetMessage.trace.find((t) => t.id === drawer.traceId)
      : undefined;

  return (
    <aside
      className="flex w-[380px] shrink-0 flex-col overflow-hidden rounded-xl bg-rail"
      aria-label="Evidence inspector"
    >
      <div className="flex h-12 items-center justify-between px-3">
        <div>
          <div className="text-sm font-semibold">Evidence inspector</div>
          <div className="font-mono text-[10px] text-muted-foreground">
            {all.length} source{all.length === 1 ? "" : "s"} for this answer
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={() => setDrawer({ open: false })}
          aria-label="Close evidence inspector"
        >
          <X className="size-4" />
        </Button>
      </div>

      {trace && <TraceStepDetails trace={trace} />}

      <Tabs
        value={drawer.tab}
        onValueChange={(v) => setDrawer({ tab: v as DrawerTab })}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TabsList className="mx-3 mt-3 grid grid-cols-3">
          <TabsTrigger value="sql" className="text-xs">
            SQL & Data
          </TabsTrigger>
          <TabsTrigger value="text" className="text-xs">
            Filings & Web
          </TabsTrigger>
          <TabsTrigger value="python" className="text-xs">
            Python Audit
          </TabsTrigger>
        </TabsList>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {(["sql", "text", "python"] as const).map((tab) => (
            <TabsContent key={tab} value={tab} className="mt-0">
              <TabBody
                items={all.filter((entry) => kindTab(entry.ev) === tab)}
                focusId={drawer.evidenceId}
                focusMessageId={targetMessage?.id ?? null}
              />
            </TabsContent>
          ))}
        </div>
      </Tabs>
    </aside>
  );
}

type KeyedEvidence = { key: string; messageId: string; ev: Evidence };

function truncateLabel(text: string, max = 44): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function TabBody({
  items,
  focusId,
  focusMessageId,
}: {
  items: KeyedEvidence[];
  focusId: string | null;
  focusMessageId: string | null;
}) {
  const matched =
    (focusMessageId && focusId
      ? items.find((item) => item.messageId === focusMessageId && item.ev.id === focusId)
      : undefined) ??
    (focusId ? items.findLast((item) => item.ev.id === focusId) : undefined) ??
    items.at(-1);
  const initialKey = matched?.key ?? "";
  const [selectedKey, setSelectedKey] = useState(initialKey);
  useEffect(() => setSelectedKey(initialKey), [initialKey]);
  const active = items.find((item) => item.key === selectedKey) ?? items.at(-1);
  if (!active)
    return (
      <p className="pt-6 text-center text-sm text-muted-foreground">
        No sources of this type for this answer.
      </p>
    );
  const ev = active.ev;
  return (
    <div className="space-y-3">
      {items.length > 1 && (
        <Select value={active.key} onValueChange={setSelectedKey}>
          <SelectTrigger className="h-8 w-full min-w-0 text-xs" aria-label="Choose source">
            <SelectValue className="truncate" />
          </SelectTrigger>
          <SelectContent className="w-[var(--radix-select-trigger-width)] max-w-[var(--radix-select-trigger-width)]">
            {items.map((item, i) => (
              <SelectItem key={item.key} value={item.key} title={item.ev.title} className="text-xs">
                <span className="block truncate">
                  {i + 1}. {truncateLabel(item.ev.title)}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {ev.kind === "sql" && <SqlView ev={ev} />}
      {ev.kind === "text" && <TextView ev={ev} />}
      {ev.kind === "web" && <WebView ev={ev} />}
      {ev.kind === "python" && <PythonView ev={ev} />}
    </div>
  );
}

const SQL_KEYWORDS = new Set([
  "SELECT",
  "FROM",
  "WHERE",
  "INNER",
  "LEFT",
  "RIGHT",
  "FULL",
  "OUTER",
  "JOIN",
  "ON",
  "AND",
  "OR",
  "NOT",
  "IN",
  "IS",
  "NULL",
  "AS",
  "ORDER",
  "BY",
  "GROUP",
  "HAVING",
  "LIMIT",
  "OFFSET",
  "ASC",
  "DESC",
  "DISTINCT",
  "ILIKE",
  "LIKE",
  "BETWEEN",
  "CASE",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
  "UNION",
  "ALL",
  "WITH",
  "COUNT",
  "SUM",
  "AVG",
  "MIN",
  "MAX",
  "CAST",
  "COALESCE",
  "TRUE",
  "FALSE",
]);

const PY_KEYWORDS = new Set([
  "import",
  "from",
  "as",
  "def",
  "return",
  "class",
  "if",
  "elif",
  "else",
  "for",
  "in",
  "while",
  "try",
  "except",
  "finally",
  "with",
  "and",
  "or",
  "not",
  "is",
  "None",
  "True",
  "False",
  "lambda",
  "pass",
  "break",
  "continue",
  "raise",
  "yield",
  "async",
  "await",
]);

const PY_BUILTINS = new Set([
  "print",
  "len",
  "sum",
  "round",
  "float",
  "int",
  "str",
  "dict",
  "list",
  "set",
  "tuple",
  "abs",
  "min",
  "max",
  "zip",
  "enumerate",
  "range",
  "sorted",
  "isinstance",
  "type",
]);

function highlightTokens(code: string, lang: "sql" | "python") {
  const pattern =
    lang === "sql"
      ? /(--[^\n]*|'(?:''|[^'])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
      : /(#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(code)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(code.slice(lastIndex, match.index));
    }
    const token = match[0];
    let cls = "";
    if (
      (lang === "sql" && token.startsWith("--")) ||
      (lang === "python" && token.startsWith("#"))
    ) {
      cls = "text-muted-foreground/75 italic";
    } else if (token.startsWith("'") || token.startsWith('"')) {
      cls = "text-positive";
    } else if (/^\d/.test(token)) {
      cls = "text-warn";
    } else if (lang === "sql" && SQL_KEYWORDS.has(token.toUpperCase())) {
      cls = "font-semibold text-brand";
    } else if (lang === "python" && PY_KEYWORDS.has(token)) {
      cls = "font-semibold text-brand";
    } else if (lang === "python" && PY_BUILTINS.has(token)) {
      cls = "text-hit";
    }

    nodes.push(
      cls ? (
        <span key={idx++} className={cls}>
          {token}
        </span>
      ) : (
        token
      ),
    );
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < code.length) {
    nodes.push(code.slice(lastIndex));
  }
  return nodes;
}

function Code({ children, lang }: { children: string; lang?: "sql" | "python" }) {
  const highlighted = useMemo(
    () => (lang ? highlightTokens(children, lang) : children),
    [children, lang],
  );
  return (
    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-code p-2.5 font-mono text-[11px] leading-relaxed text-foreground/95">
      {highlighted}
    </pre>
  );
}

function SqlView({ ev }: { ev: SqlEvidence }) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const rows = useMemo(() => {
    if (!sort) return ev.rows;
    return [...ev.rows].sort((a, b) => {
      const x = a[sort.col] ?? "";
      const y = b[sort.col] ?? "";
      return (
        (typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y))) * sort.dir
      );
    });
  }, [ev.rows, sort]);
  const exportCsv = () => {
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const csv = [ev.columns, ...rows].map((r) => r.map(esc).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${ev.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <>
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium">{ev.title}</span>
        <Pill tone="hit">{fmtMs(ev.latencyMs)}</Pill>
      </div>
      <Code lang="sql">{ev.query}</Code>
      {ev.ontologyMatches &&
        ((ev.ontologyMatches.metrics?.length ?? 0) > 0 ||
          (ev.ontologyMatches.sectors?.length ?? 0) > 0 ||
          (ev.ontologyMatches.incidents?.length ?? 0) > 0) && (
          <details className="rounded-xl border border-border bg-surface px-2.5 py-2">
            <summary className="cursor-pointer text-xs font-medium">
              Ontology matches
              <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">
                {ev.ontologyMatches.metrics?.length ?? 0} metrics ·{" "}
                {ev.ontologyMatches.tags?.length ?? 0} tags
              </span>
            </summary>
            <div className="mt-2 space-y-2 text-[11px]">
              {(ev.ontologyMatches.metrics?.length ?? 0) > 0 && (
                <div>
                  <div className="font-mono text-[10px] uppercase text-muted-foreground">
                    Metrics
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {ev.ontologyMatches.metrics!.map((m) => (
                      <Pill key={m} tone="brand">
                        {m}
                      </Pill>
                    ))}
                  </div>
                </div>
              )}
              {(ev.ontologyMatches.tags?.length ?? 0) > 0 && (
                <div>
                  <div className="font-mono text-[10px] uppercase text-muted-foreground">
                    XBRL Tags
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {ev.ontologyMatches.tags!.map((t) => (
                      <span
                        key={t}
                        className="rounded bg-code px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {(ev.ontologyMatches.sectors?.length ?? 0) > 0 && (
                <div>
                  <div className="font-mono text-[10px] uppercase text-muted-foreground">
                    Sectors
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {ev.ontologyMatches.sectors!.map((s) => (
                      <Pill key={s} tone="slate">
                        {s}
                      </Pill>
                    ))}
                  </div>
                </div>
              )}
              {(ev.ontologyMatches.incidents?.length ?? 0) > 0 && (
                <div>
                  <div className="font-mono text-[10px] uppercase text-muted-foreground">
                    8-K Incidents
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {ev.ontologyMatches.incidents!.map((inc) => (
                      <Pill key={inc} tone="amber">
                        {inc}
                      </Pill>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </details>
        )}
      {ev.definitions && (
        <details className="rounded-xl border border-border bg-surface px-2.5 py-2">
          <summary className="cursor-pointer text-xs font-medium">XBRL metric definitions</summary>
          <div className="mt-2 space-y-2">
            {ev.definitions.map((d) => (
              <div key={d.tag}>
                <div className="break-all font-mono text-[10.5px] text-brand">{d.tag}</div>
                <p className="mt-0.5 text-xs text-muted-foreground">{d.definition}</p>
              </div>
            ))}
            <p className="text-[10.5px] text-muted-foreground">USD figures shown per filing UOM.</p>
          </div>
        </details>
      )}
      <div className="flex items-center justify-between">
        <span className="font-mono text-[11px] text-muted-foreground">
          {ev.rows.length} rows · SUB ⋈ NUM
        </span>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={exportCsv}>
          <Download className="size-3.5" />
          CSV
        </Button>
      </div>
      <div className="max-h-80 overflow-auto rounded-xl border border-border">
        <table className="tnum w-full font-mono text-[10.5px]">
          <thead className="sticky top-0 bg-secondary">
            <tr>
              {ev.columns.map((c, i) => (
                <th key={c} className="px-1.5 py-1 text-left font-medium whitespace-nowrap">
                  <Button
                    variant="plain"
                    size="plain"
                    className="inline-flex items-center gap-0.5"
                    onClick={() =>
                      setSort((s) => ({ col: i, dir: s?.col === i && s.dir === 1 ? -1 : 1 }))
                    }
                  >
                    {c}
                    <ArrowDownUp
                      className={cn(
                        "size-2.5",
                        sort?.col === i ? "text-brand" : "text-muted-foreground",
                      )}
                    />
                  </Button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-border/60">
                {r.map((v, j) => (
                  <td
                    key={j}
                    className={cn(
                      "px-1.5 py-0.5 whitespace-nowrap",
                      typeof v === "number" && "text-right",
                    )}
                  >
                    {typeof v === "number" ? v.toLocaleString() : v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function TextView({ ev }: { ev: TextEvidence }) {
  return (
    <>
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium">{ev.title}</span>
        <Pill tone={ev.source === "8-K" ? "amber" : "slate"}>{ev.source}</Pill>
      </div>
      {ev.passages.map((p) => {
        const [a, b] = p.text.split(p.highlight);
        return (
          <div key={p.adsh} className="rounded-xl border border-border bg-card p-2.5">
            <div className="mb-1.5 flex flex-wrap items-center gap-1">
              <span className="font-mono text-xs font-semibold text-brand">{p.ticker}</span>
              <Pill>{p.form}</Pill>
              <Pill>filed {p.filed}</Pill>
            </div>
            <div className="mb-1.5 font-mono text-[10px] text-muted-foreground">
              adsh {p.adsh} · {p.section}
            </div>
            <p className="text-[12.5px] leading-relaxed">
              {a}
              <mark className="rounded-sm bg-highlight/60 px-0.5 text-foreground">
                {p.highlight}
              </mark>
              {b}
            </p>
          </div>
        );
      })}
    </>
  );
}

function WebView({ ev }: { ev: WebEvidence }) {
  const scraped = (ev.scrapedPages ?? []).filter((p) => p.success && p.markdown);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[12px] font-medium">{ev.title}</span>
        {ev.latencyMs > 0 && <Pill>{fmtMs(ev.latencyMs)}</Pill>}
      </div>
      {ev.query && (
        <div className="rounded-xl border border-border bg-surface px-2.5 py-1.5 font-mono text-[10.5px] text-muted-foreground">
          query: <span className="text-foreground">{ev.query}</span>
        </div>
      )}
      <div className="space-y-2">
        {ev.results.map((r, i) => {
          const meta = [r.publisher, r.date].filter(Boolean).join(" · ");
          return (
            <div
              key={r.url || i}
              className="space-y-1 rounded-xl border border-border bg-card p-2.5"
            >
              {r.url ? (
                <a
                  href={r.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-start justify-between gap-1.5 text-[12.5px] font-medium text-foreground hover:text-brand"
                >
                  <span className="leading-snug">{r.title}</span>
                  <ExternalLink className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                </a>
              ) : (
                <div className="text-[12.5px] font-medium">{r.title}</div>
              )}
              {meta && <div className="font-mono text-[10px] text-muted-foreground">{meta}</div>}
              {r.snippet && (
                <p className="text-[12px] leading-relaxed text-muted-foreground">{r.snippet}</p>
              )}
            </div>
          );
        })}
      </div>

      {scraped.length > 0 && (
        <div className="space-y-2 pt-1">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Scraped content ({scraped.length})
          </div>
          {scraped.map((page, i) => (
            <details key={page.url || i} className="rounded-xl border border-border bg-card p-2.5">
              <summary className="flex cursor-pointer items-center justify-between gap-2 text-[12px] font-medium text-foreground">
                <span className="min-w-0 truncate">{page.title || page.url}</span>
                {page.url && (
                  <a
                    href={page.url}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="shrink-0 text-muted-foreground hover:text-brand"
                    aria-label="Open scraped page"
                  >
                    <ExternalLink className="size-3" />
                  </a>
                )}
              </summary>
              <div className="mt-2 max-h-72 overflow-y-auto border-t border-border/60 pt-2">
                <MarkdownContent
                  text={page.markdown.slice(0, 4000)}
                  className="space-y-2 text-[12px]"
                />
              </div>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

function PythonView({ ev }: { ev: PythonEvidence }) {
  const hasMeta =
    Boolean(ev.sandboxId) || ev.exitCode !== undefined || Boolean(ev.timedOut) || ev.latencyMs > 0;
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[12px] font-medium">{ev.title}</span>
        <Pill tone="hit">{fmtMs(ev.latencyMs)}</Pill>
      </div>
      {hasMeta && (
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
          {ev.sandboxId && <Pill tone="slate">sandbox {ev.sandboxId}</Pill>}
          {ev.exitCode !== undefined && (
            <Pill tone={ev.exitCode === 0 ? "hit" : "neg"}>exit {ev.exitCode}</Pill>
          )}
          {ev.timedOut && <Pill tone="amber">timed out</Pill>}
        </div>
      )}
      <Code lang="python">{ev.code}</Code>
      <div className="rounded-xl border border-border">
        <div className="border-b border-border bg-secondary px-2 py-1 text-[11px] font-medium">
          Intermediate variables
        </div>
        <table className="tnum w-full font-mono text-[11px]">
          <tbody>
            {ev.variables.map((v) => (
              <tr key={v.name} className="border-t border-border/60 first:border-0">
                <td className="px-2 py-0.5 text-muted-foreground">{v.name}</td>
                <td className="px-2 py-0.5 text-right">{v.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="rounded-xl border border-hit/40 bg-hit/10 p-2 font-mono text-[11px]">
        <span className="text-hit">result</span> {ev.result}
      </div>
    </>
  );
}

function formatMetaValue(val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (typeof val === "number") return val.toLocaleString();
  if (typeof val === "string") return val;
  if (Array.isArray(val)) return `${val.length} item${val.length === 1 ? "" : "s"}`;
  if (typeof val === "object")
    return `${Object.keys(val as Record<string, unknown>).length} field(s)`;
  return String(val);
}

function humanizeKey(key: string): string {
  return key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function TraceStepDetails({ trace }: { trace: import("@/lib/sim/types").TraceEvent }) {
  const statusTone =
    trace.status === "ok"
      ? "hit"
      : trace.status === "running"
        ? "brand"
        : trace.status === "warn"
          ? "amber"
          : "neg";
  const statusLabel =
    trace.rawStatus ??
    (trace.status === "running"
      ? "started"
      : trace.status === "error"
        ? "failed"
        : trace.status === "warn"
          ? "waiting"
          : "done");

  const metaEntries = Object.entries(trace.meta ?? {}).filter(
    ([k, v]) => k !== "node" && k !== "status" && v !== undefined && v !== null && v !== "",
  );

  return (
    <div className="mx-3 mb-2 space-y-2 rounded-xl border border-border bg-surface p-3">
      <div className="flex items-center gap-2">
        <StatusIcon status={trace.status} />
        <KindIcon kind={trace.kind} className="text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{trace.label}</span>
        <Pill tone={statusTone}>{statusLabel}</Pill>
      </div>

      {trace.detail && <Markdownish text={trace.detail} />}

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <table className="tnum w-full text-[11.5px]">
          <tbody className="divide-y divide-border/60">
            <tr>
              <td className="w-32 px-2.5 py-1.5 font-mono text-[10.5px] text-muted-foreground">
                Status
              </td>
              <td className="px-2.5 py-1.5 font-medium capitalize text-foreground">
                {statusLabel}
              </td>
            </tr>
            <tr>
              <td className="w-32 px-2.5 py-1.5 font-mono text-[10.5px] text-muted-foreground">
                Duration
              </td>
              <td className="px-2.5 py-1.5 font-mono text-foreground">
                {trace.status === "running"
                  ? "Running…"
                  : trace.latencyMs > 0
                    ? fmtMs(trace.latencyMs)
                    : "< 10ms"}
              </td>
            </tr>
            {typeof trace.meta?.node === "string" && (
              <tr>
                <td className="w-32 px-2.5 py-1.5 font-mono text-[10.5px] text-muted-foreground">
                  Agent node
                </td>
                <td className="px-2.5 py-1.5 font-mono text-brand">{trace.meta.node}</td>
              </tr>
            )}
            {metaEntries.map(([key, value]) => (
              <tr key={key}>
                <td className="w-32 px-2.5 py-1.5 font-mono text-[10.5px] text-muted-foreground">
                  {humanizeKey(key)}
                </td>
                <td className="break-words px-2.5 py-1.5 font-mono text-[11px] text-foreground">
                  {formatMetaValue(value)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {trace.meta && (
        <details className="text-[11px]">
          <summary className="cursor-pointer font-mono text-[10.5px] text-muted-foreground hover:text-foreground">
            Raw event payload
          </summary>
          <pre className="mt-1.5 max-h-40 overflow-auto rounded-xl border border-border bg-code p-2 font-mono text-[10px] leading-relaxed text-muted-foreground">
            {JSON.stringify(trace.meta, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}

/** Tiny renderer for trace details: bullet lines, **bold** and `code`. */
function Markdownish({ text, className }: { text: string; className?: string }) {
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((p, i) =>
      p.startsWith("**") ? (
        <strong key={i}>{p.slice(2, -2)}</strong>
      ) : p.startsWith("`") ? (
        <code key={i} className="rounded bg-code px-1 font-mono text-[11px]">
          {p.slice(1, -1)}
        </code>
      ) : (
        p
      ),
    );
  return (
    <div className={cn("space-y-1 text-[12px] text-muted-foreground", className)}>
      {text
        .split("\n")
        .filter(Boolean)
        .map((l, i) =>
          l.startsWith("- ") ? (
            <div key={i} className="flex gap-1.5">
              <span>•</span>
              <span>{inline(l.slice(2))}</span>
            </div>
          ) : (
            <p key={i}>{inline(l)}</p>
          ),
        )}
    </div>
  );
}
