import { Link } from "@tanstack/react-router";
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Coins,
  Copy,
  Cpu,
  ExternalLink,
  Layers,
  Search,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MarkdownContent } from "@/components/workspace/MarkdownContent";
import { getDefaultUser, listMessages, listSessions } from "@/lib/api/client";
import {
  getMessageTrace,
  listSessionTraces,
  type MessageTraceDetail,
  type MessageTraceSummary,
  type TraceSpanOut,
} from "@/lib/api/traces";
import type { BackendMessage, BackendSession } from "@/lib/api/types";
import { cn } from "@/lib/utils";

import { type PayloadViewMode, SpanPayloadRenderer } from "./SpanPayloadRenderer";

type SpanFilter = "all" | "llm" | "tool" | "node" | "error";

interface SpanNode {
  span: TraceSpanOut;
  children: SpanNode[];
}

interface FlatSpanRow {
  node: SpanNode;
  depth: number;
  isLast: boolean;
  ancestorsHaveNext: boolean[];
}

function formatMs(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return "0ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatCost(usd: number | null | undefined): string {
  if (!usd || usd <= 0) return "$0.0000";
  if (usd < 0.0001) return "<$0.0001";
  return `$${usd.toFixed(4)}`;
}

function formatTokens(n: number | null | undefined): string {
  if (!n) return "0";
  return n.toLocaleString();
}

function isInternalWrapper(span: TraceSpanOut, isRoot: boolean): boolean {
  const n = span.name;
  if (span.span_type === "state") return true;
  if (!isRoot && n === "LangGraph") return true;
  if (n === "__start__" || n === "__end__" || n === "PydanticOutputParser") return true;
  if (
    n.startsWith("fan_out_") ||
    n.startsWith("route_") ||
    n === "should_continue" ||
    n === "advance_wave" ||
    n === "finalize_execution"
  ) {
    return true;
  }
  return false;
}

function buildSpanTree(spans: TraceSpanOut[]): SpanNode[] {
  const map = new Map<string, SpanNode>();
  const roots: SpanNode[] = [];
  for (const s of spans) {
    map.set(s.id, { span: s, children: [] });
  }
  for (const s of spans) {
    const node = map.get(s.id)!;
    if (s.parent_span_id && map.has(s.parent_span_id)) {
      map.get(s.parent_span_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

function pruneInternalNodes(nodes: SpanNode[], depth = 0): SpanNode[] {
  const out: SpanNode[] = [];
  for (const node of nodes) {
    const prunedChildren = pruneInternalNodes(node.children, depth + 1);
    if (isInternalWrapper(node.span, depth === 0)) {
      out.push(...prunedChildren);
    } else {
      out.push({ span: node.span, children: prunedChildren });
    }
  }
  return out;
}

function flattenVisible(
  nodes: SpanNode[],
  collapsed: Set<string>,
  filter: SpanFilter,
  depth = 0,
  ancestorsHaveNext: boolean[] = [],
): FlatSpanRow[] {
  const matchesFilter = (s: TraceSpanOut): boolean => {
    if (filter === "all") return true;
    if (filter === "error") return s.status === "error";
    if (filter === "node")
      return s.span_type === "node" || s.span_type === "chain" || s.span_type === "gate";
    return s.span_type === filter;
  };
  const subtreeMatches = (n: SpanNode): boolean =>
    matchesFilter(n.span) || n.children.some(subtreeMatches);

  const visibleNodes = filter === "all" ? nodes : nodes.filter(subtreeMatches);
  const out: FlatSpanRow[] = [];

  visibleNodes.forEach((n, idx) => {
    const isLast = idx === visibleNodes.length - 1;
    out.push({ node: n, depth, isLast, ancestorsHaveNext });
    if (!collapsed.has(n.span.id) && n.children.length > 0) {
      const nextAncestors = depth === 0 ? [] : [...ancestorsHaveNext, !isLast];
      out.push(...flattenVisible(n.children, collapsed, filter, depth + 1, nextAncestors));
    }
  });
  return out;
}

function spanTypeStyle(type: string): { bar: string; badge: string; icon: React.ReactNode } {
  switch (type) {
    case "llm":
      return {
        bar: "bg-violet-500/80",
        badge: "border-violet-500/30 bg-violet-500/10 text-violet-600 dark:text-violet-300",
        icon: <Sparkles className="size-3" />,
      };
    case "tool":
      return {
        bar: "bg-amber-500/80",
        badge: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
        icon: <Wrench className="size-3" />,
      };
    case "gate":
      return {
        bar: "bg-sky-500/80",
        badge: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
        icon: <Activity className="size-3" />,
      };
    case "node":
      return {
        bar: "bg-emerald-500/75",
        badge: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        icon: <Cpu className="size-3" />,
      };
    default:
      return {
        bar: "bg-slate-400/75",
        badge: "border-border bg-secondary text-muted-foreground",
        icon: <Layers className="size-3" />,
      };
  }
}

function statusBadgeStyle(status: string): string {
  switch (status) {
    case "error":
      return "border-destructive/40 bg-destructive/10 text-destructive";
    case "interrupted":
      return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300";
    default:
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
}

function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
      onClick={() => {
        navigator.clipboard?.writeText(value).catch(() => {});
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
      {copied ? "Copied" : label}
    </Button>
  );
}

export function TracesPage() {
  const [sessions, setSessions] = useState<BackendSession[]>([]);
  const [search, setSearch] = useState("");
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<BackendMessage[]>([]);
  const [summaries, setSummaries] = useState<Record<string, MessageTraceSummary>>({});
  const [loadingSession, setLoadingSession] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [traceDetail, setTraceDetail] = useState<MessageTraceDetail | null>(null);
  const [loadingTrace, setLoadingTrace] = useState(false);
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);
  const [spanFilter, setSpanFilter] = useState<SpanFilter>("all");
  const [showInternal, setShowInternal] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [payloadViewMode, setPayloadViewMode] = useState<PayloadViewMode>("rendered");

  useEffect(() => {
    let active = true;
    setLoadingSessions(true);
    getDefaultUser()
      .then((user) => listSessions(user.id))
      .then((list) => {
        if (!active) return;
        setSessions(list);
        if (list.length > 0) setSelectedSessionId(list[0].id);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoadingSessions(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedSessionId) return;
    let active = true;
    setLoadingSession(true);
    setTraceDetail(null);
    setSelectedSpanId(null);
    setError(null);
    Promise.all([listMessages(selectedSessionId), listSessionTraces(selectedSessionId)])
      .then(([msgs, sums]) => {
        if (!active) return;
        setMessages(msgs);
        const byId: Record<string, MessageTraceSummary> = {};
        for (const s of sums) byId[s.message_id] = s;
        setSummaries(byId);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoadingSession(false);
      });
    return () => {
      active = false;
    };
  }, [selectedSessionId]);

  const openTrace = (messageId: string) => {
    setLoadingTrace(true);
    setSpanFilter("all");
    setCollapsed(new Set());
    getMessageTrace(messageId)
      .then((detail) => {
        setTraceDetail(detail);
        setSelectedSpanId(detail.spans[0]?.id ?? null);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoadingTrace(false));
  };

  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sessions, search]);

  const sessionTotals = useMemo(() => {
    const vals = Object.values(summaries);
    return {
      turns: vals.length,
      tokens: vals.reduce((acc, v) => acc + v.total_tokens, 0),
      cost: vals.reduce((acc, v) => acc + v.estimated_cost_usd, 0),
      avgLatency: vals.length
        ? Math.round(vals.reduce((acc, v) => acc + v.total_latency_ms, 0) / vals.length)
        : 0,
    };
  }, [summaries]);

  const activeSession = sessions.find((s) => s.id === selectedSessionId) ?? null;

  const rawTree = useMemo(
    () => (traceDetail ? buildSpanTree(traceDetail.spans) : []),
    [traceDetail],
  );
  const displayTree = useMemo(
    () => (showInternal ? rawTree : pruneInternalNodes(rawTree)),
    [rawTree, showInternal],
  );
  const visibleRows = useMemo(
    () => flattenVisible(displayTree, collapsed, spanFilter),
    [displayTree, collapsed, spanFilter],
  );

  const timeBounds = useMemo(() => {
    const spans = (traceDetail?.spans ?? []).filter((s) => s.span_type !== "state");
    if (spans.length === 0) return { minStart: 0, totalMs: 1 };
    let minStart = Infinity;
    let maxEnd = -Infinity;
    for (const s of spans) {
      const start = new Date(s.started_at).getTime();
      const end = s.ended_at ? new Date(s.ended_at).getTime() : start + (s.latency_ms ?? 0);
      if (start < minStart) minStart = start;
      if (end > maxEnd) maxEnd = end;
    }
    return { minStart, totalMs: Math.max(1, maxEnd - minStart) };
  }, [traceDetail]);

  const selectedSpan =
    traceDetail?.spans.find((s) => s.id === selectedSpanId) ??
    visibleRows[0]?.node.span ??
    traceDetail?.spans[0] ??
    null;

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground">
      {/* Left sessions rail */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-rail">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <Activity className="size-4 text-primary" />
            <span className="text-sm font-semibold tracking-tight">Traceability</span>
          </div>
          <Link
            to="/app"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            Chat
          </Link>
        </div>

        <div className="p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search sessions..."
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {loadingSessions ? (
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              Loading sessions...
            </div>
          ) : filteredSessions.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              No sessions found.
            </div>
          ) : (
            <ul className="space-y-1">
              {filteredSessions.map((sess) => {
                const active = sess.id === selectedSessionId;
                return (
                  <li key={sess.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedSessionId(sess.id)}
                      className={cn(
                        "flex w-full cursor-pointer flex-col rounded-md px-3 py-2 text-left transition-colors",
                        active
                          ? "bg-accent text-foreground"
                          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                      )}
                    >
                      <span className="truncate text-[13px] font-medium">{sess.title}</span>
                      <span className="mt-0.5 text-[10.5px] text-muted-foreground">
                        {new Date(sess.updated_at || sess.created_at).toLocaleString()}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* Main content */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-border bg-card px-5 py-3">
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold tracking-tight">
              {activeSession?.title ?? "Agent Ops & Traceability"}
            </h1>
            <p className="text-xs text-muted-foreground">
              Inspect latency waterfalls, token budgets, tool payloads, and model costs per turn.
            </p>
          </div>
          <div className="flex items-center gap-4 font-mono text-xs">
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <Layers className="size-3.5" />
              <span className="tnum text-foreground">{sessionTotals.turns}</span> turns
            </div>
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <Sparkles className="size-3.5" />
              <span className="tnum text-foreground">{formatTokens(sessionTotals.tokens)}</span>{" "}
              tok
            </div>
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <Coins className="size-3.5" />
              <span className="tnum text-foreground">{formatCost(sessionTotals.cost)}</span>
            </div>
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <Clock className="size-3.5" />
              <span className="tnum text-foreground">{formatMs(sessionTotals.avgLatency)}</span> avg
            </div>
          </div>
        </header>

        {error && (
          <div className="mx-5 mt-3 flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertCircle className="size-4 shrink-0" />
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => setError(null)} className="cursor-pointer">
              <X className="size-3.5" />
            </button>
          </div>
        )}

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div
            className={cn(
              "min-h-0 overflow-y-auto px-5 py-4 transition-all",
              traceDetail || loadingTrace
                ? "w-[30%] min-w-[280px] border-r border-border"
                : "flex-1",
            )}
          >
            {loadingSession ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                Loading session messages...
              </div>
            ) : messages.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                No messages in this session yet.
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-3.5">
                {messages.map((msg) => {
                  const isUser = msg.role === "user";
                  const summary = summaries[msg.id];
                  const isSelected = traceDetail?.message_id === msg.id;

                  return (
                    <div
                      key={msg.id}
                      className={cn(
                        "rounded-lg border p-3.5",
                        isUser
                          ? "border-border bg-muted/30"
                          : isSelected
                            ? "border-primary/50 bg-card ring-1 ring-primary/20"
                            : "border-border bg-card",
                      )}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <Badge variant={isUser ? "secondary" : "outline"} className="text-[10.5px]">
                          {isUser ? "User Query" : "Assistant"}
                        </Badge>
                        <span className="font-mono text-[10.5px] text-muted-foreground">
                          {new Date(msg.created_at).toLocaleTimeString()}
                        </span>
                      </div>

                      <div className="text-sm leading-relaxed">
                        {isUser ? (
                          <p className="whitespace-pre-wrap">{msg.content}</p>
                        ) : (
                          <MarkdownContent text={msg.content || "_No response content_"} />
                        )}
                      </div>

                      {!isUser && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-muted-foreground">
                            {summary ? (
                              <>
                                <span>{formatMs(summary.total_latency_ms)}</span>
                                <span>·</span>
                                <span>{formatTokens(summary.total_tokens)} tok</span>
                                <span>·</span>
                                <span>{formatCost(summary.estimated_cost_usd)}</span>
                                <span>·</span>
                                <span>{summary.span_count} spans</span>
                                {summary.error_count > 0 && (
                                  <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                                    {summary.error_count} err
                                  </Badge>
                                )}
                              </>
                            ) : (
                              <span>No trace summary</span>
                            )}
                          </div>
                          <Button
                            size="sm"
                            variant={isSelected ? "default" : "outline"}
                            className="h-7 gap-1.5 text-xs"
                            onClick={() => openTrace(msg.id)}
                          >
                            <Activity className="size-3.5" />
                            View Trace
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Trace Waterfall Inspector */}
          {(loadingTrace || traceDetail) && (
            <section className="flex min-w-0 flex-1 flex-col bg-card">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Activity className="size-4 shrink-0 text-primary" />
                  <span className="truncate font-mono text-xs font-medium">
                    {traceDetail?.trace_id ?? "Loading trace..."}
                  </span>
                  {traceDetail?.trace_id && (
                    <CopyButton value={traceDetail.trace_id} label="ID" />
                  )}
                  {traceDetail?.langsmith_url && (
                    <a
                      href={traceDetail.langsmith_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-primary hover:underline"
                    >
                      Open in LangSmith
                      <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowInternal((v) => !v)}
                    className={cn(
                      "cursor-pointer rounded-md border px-2 py-0.5 text-[11px] transition-colors",
                      showInternal
                        ? "border-primary/40 bg-primary/10 font-medium text-primary"
                        : "border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {showInternal ? "Hide internal" : "Show internal"}
                  </button>
                  <div className="flex items-center gap-0.5 rounded-md border border-border bg-muted/40 p-0.5">
                    {(["all", "llm", "tool", "node", "error"] as SpanFilter[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setSpanFilter(f)}
                        className={cn(
                          "cursor-pointer rounded px-2 py-0.5 text-[11px] capitalize transition-colors",
                          spanFilter === f
                            ? "bg-background font-medium text-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    onClick={() => {
                      setTraceDetail(null);
                      setSelectedSpanId(null);
                    }}
                    aria-label="Close trace inspector"
                  >
                    <X className="size-4" />
                  </Button>
                </div>
              </div>

              {loadingTrace ? (
                <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                  Loading execution trace...
                </div>
              ) : traceDetail && traceDetail.spans.length === 0 ? (
                <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
                  No spans recorded for this message yet. New turns will automatically capture full
                  nested LLM, node, and tool spans.
                </div>
              ) : (
                traceDetail && (
                  <>
                    <div className="flex shrink-0 flex-wrap items-center gap-4 border-b border-border bg-muted/20 px-4 py-1.5 font-mono text-[11px]">
                      <span>
                        Latency:{" "}
                        <strong className="text-foreground">
                          {formatMs(traceDetail.summary.total_latency_ms)}
                        </strong>
                      </span>
                      <span>
                        Input:{" "}
                        <strong className="text-foreground">
                          {formatTokens(traceDetail.summary.input_tokens)}
                        </strong>
                      </span>
                      <span>
                        Output:{" "}
                        <strong className="text-foreground">
                          {formatTokens(traceDetail.summary.output_tokens)}
                        </strong>
                      </span>
                      {traceDetail.summary.thinking_tokens > 0 && (
                        <span>
                          Thinking:{" "}
                          <strong className="text-foreground">
                            {formatTokens(traceDetail.summary.thinking_tokens)}
                          </strong>
                        </span>
                      )}
                      <span>
                        Cost:{" "}
                        <strong className="text-foreground">
                          {formatCost(traceDetail.summary.estimated_cost_usd)}
                        </strong>
                      </span>
                      <span>
                        LLM:{" "}
                        <strong className="text-foreground">{traceDetail.summary.llm_calls}</strong>
                      </span>
                      <span>
                        Tools:{" "}
                        <strong className="text-foreground">
                          {traceDetail.summary.tool_calls}
                        </strong>
                      </span>
                      {!traceDetail.summary.has_detailed_spans && (
                        <Badge variant="secondary" className="h-4 text-[10px]">
                          Legacy summary
                        </Badge>
                      )}
                    </div>

                    <div className="min-h-0 flex-1 overflow-hidden">
                      <ResizablePanelGroup orientation="horizontal">
                        {/* Left: Tree + Waterfall */}
                        <ResizablePanel defaultSize={46} minSize={26} className="min-w-0">
                          <div className="h-full overflow-y-auto p-2">
                            {visibleRows.map(({ node, depth, isLast, ancestorsHaveNext }) => {
                              const s = node.span;
                              const style = spanTypeStyle(s.span_type);
                              const start = new Date(s.started_at).getTime();
                              const dur = s.ended_at
                                ? new Date(s.ended_at).getTime() - start
                                : (s.latency_ms ?? 0);
                              const leftPct = Math.max(
                                0,
                                Math.min(
                                  100,
                                  ((start - timeBounds.minStart) / timeBounds.totalMs) * 100,
                                ),
                              );
                              const widthPct = Math.max(
                                1.5,
                                Math.min(100 - leftPct, (dur / timeBounds.totalMs) * 100),
                              );
                              const hasKids = node.children.length > 0;
                              const isCollapsed = collapsed.has(s.id);
                              const isSelected = selectedSpan?.id === s.id;

                              return (
                                <div
                                  key={s.id}
                                  onClick={() => setSelectedSpanId(s.id)}
                                  className={cn(
                                    "group relative flex cursor-pointer items-stretch rounded-md border-l-2 transition-colors",
                                    isSelected
                                      ? "border-l-primary bg-primary/15 ring-1 ring-inset ring-primary/50"
                                      : "border-l-transparent hover:bg-muted/60",
                                  )}
                                >
                                  {/* LangSmith-style tree guide lines */}
                                  <div className="flex shrink-0 items-stretch pl-1">
                                    {ancestorsHaveNext.map((hasNext, idx) => (
                                      <div key={idx} className="relative w-4 shrink-0">
                                        {hasNext && (
                                          <span className="absolute top-0 bottom-0 left-1/2 w-[1.5px] -translate-x-1/2 bg-muted-foreground/45" />
                                        )}
                                      </div>
                                    ))}
                                    {depth > 0 && (
                                      <div className="relative w-4 shrink-0">
                                        <span
                                          className={cn(
                                            "absolute top-0 left-1/2 w-[1.5px] -translate-x-1/2 bg-muted-foreground/45",
                                            isLast ? "h-4" : "bottom-0",
                                          )}
                                        />
                                        <span className="absolute top-4 right-0 left-1/2 h-[1.5px] bg-muted-foreground/45" />
                                      </div>
                                    )}
                                  </div>

                                  <div className="min-w-0 flex-1 py-1.5 pr-2">
                                    <div className="flex items-center gap-1.5">
                                      <div className="flex min-w-0 flex-1 items-center gap-1">
                                        {hasKids ? (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              toggleCollapse(s.id);
                                            }}
                                            className="cursor-pointer text-muted-foreground hover:text-foreground"
                                          >
                                            {isCollapsed ? (
                                              <ChevronRight className="size-3.5" />
                                            ) : (
                                              <ChevronDown className="size-3.5" />
                                            )}
                                          </button>
                                        ) : (
                                          <span className="inline-block w-3.5 shrink-0" />
                                        )}
                                        <span
                                          className={cn(
                                            "inline-flex shrink-0 items-center gap-1 rounded border px-1 py-0.5 font-mono text-[9.5px] uppercase",
                                            style.badge,
                                          )}
                                        >
                                          {style.icon}
                                          {s.span_type}
                                        </span>
                                        <span className="truncate text-xs font-medium">
                                          {s.name}
                                        </span>
                                        {s.status === "error" && (
                                          <AlertCircle className="size-3 shrink-0 text-destructive" />
                                        )}
                                      </div>
                                      <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                                        {formatMs(s.latency_ms)}
                                      </span>
                                    </div>

                                    <div className="mt-1 flex items-center gap-2 pl-4">
                                      <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                                        <div
                                          className={cn(
                                            "absolute top-0 h-full rounded-full",
                                            style.bar,
                                          )}
                                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                        />
                                      </div>
                                      {s.total_tokens > 0 && (
                                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                                          {formatTokens(s.total_tokens)}t
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </ResizablePanel>

                        <ResizableHandle withHandle />

                        {/* Right: Selected Span Detail */}
                        <ResizablePanel defaultSize={54} minSize={30} className="min-w-0">
                          <div className="flex h-full min-w-0 flex-col overflow-hidden p-4">
                            {selectedSpan ? (
                              <Tabs
                                defaultValue="overview"
                                className="flex min-h-0 flex-1 flex-col"
                              >
                                {/* Row 1: Full name + type + status */}
                                <div className="mb-2.5 space-y-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h2 className="break-words text-base font-semibold tracking-tight text-foreground">
                                      {selectedSpan.name}
                                    </h2>
                                    <span
                                      className={cn(
                                        "inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase",
                                        spanTypeStyle(selectedSpan.span_type).badge,
                                      )}
                                    >
                                      {spanTypeStyle(selectedSpan.span_type).icon}
                                      {selectedSpan.span_type}
                                    </span>
                                    <span
                                      className={cn(
                                        "inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase",
                                        statusBadgeStyle(selectedSpan.status),
                                      )}
                                    >
                                      {selectedSpan.status}
                                    </span>
                                    {selectedSpan.model_name && (
                                      <Badge
                                        variant="secondary"
                                        className="h-5 font-mono text-[10.5px]"
                                      >
                                        {selectedSpan.model_name}
                                      </Badge>
                                    )}
                                  </div>

                                  {/* Row 2: Tabs below */}
                                  <TabsList className="h-8 w-fit">
                                    <TabsTrigger value="overview" className="text-xs">
                                      Overview
                                    </TabsTrigger>
                                    <TabsTrigger value="input" className="text-xs">
                                      Input
                                    </TabsTrigger>
                                    <TabsTrigger value="output" className="text-xs">
                                      Output
                                    </TabsTrigger>
                                    <TabsTrigger value="meta" className="text-xs">
                                      Meta
                                    </TabsTrigger>
                                    <TabsTrigger value="state" className="text-xs">
                                      State
                                    </TabsTrigger>
                                  </TabsList>
                                </div>

                                <div className="min-h-0 flex-1 overflow-y-auto pt-1">
                                  <TabsContent value="overview" className="mt-0 space-y-3">
                                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                                      <div className="rounded-lg border border-border bg-muted/20 p-3">
                                        <div className="text-[10.5px] text-muted-foreground">
                                          Latency
                                        </div>
                                        <div className="mt-1 font-mono text-sm font-semibold">
                                          {formatMs(selectedSpan.latency_ms)}
                                        </div>
                                      </div>
                                      <div className="rounded-lg border border-border bg-muted/20 p-3">
                                        <div className="text-[10.5px] text-muted-foreground">
                                          Est. Cost
                                        </div>
                                        <div className="mt-1 font-mono text-sm font-semibold">
                                          {formatCost(selectedSpan.estimated_cost_usd)}
                                        </div>
                                      </div>
                                      <div className="rounded-lg border border-border bg-muted/20 p-3">
                                        <div className="text-[10.5px] text-muted-foreground">
                                          Tokens (In / Out / Think)
                                        </div>
                                        <div className="mt-1 font-mono text-sm font-semibold">
                                          {formatTokens(selectedSpan.input_tokens)} /{" "}
                                          {formatTokens(selectedSpan.output_tokens)} /{" "}
                                          {formatTokens(selectedSpan.thinking_tokens)}
                                        </div>
                                      </div>
                                      <div className="rounded-lg border border-border bg-muted/20 p-3">
                                        <div className="text-[10.5px] text-muted-foreground">
                                          Total Tokens
                                        </div>
                                        <div className="mt-1 font-mono text-sm font-semibold">
                                          {formatTokens(selectedSpan.total_tokens)}
                                        </div>
                                      </div>
                                    </div>

                                    <div className="space-y-1.5 rounded-lg border border-border bg-muted/20 p-3 font-mono text-[11px]">
                                      <div>
                                        <span className="text-muted-foreground">Started: </span>
                                        {new Date(selectedSpan.started_at).toISOString()}
                                      </div>
                                      {selectedSpan.ended_at && (
                                        <div>
                                          <span className="text-muted-foreground">Ended: </span>
                                          {new Date(selectedSpan.ended_at).toISOString()}
                                        </div>
                                      )}
                                      <div className="flex items-center gap-1.5 break-all">
                                        <span className="shrink-0 text-muted-foreground">
                                          Span ID:
                                        </span>
                                        <span>{selectedSpan.id}</span>
                                        <CopyButton value={selectedSpan.id} label="" />
                                      </div>
                                    </div>

                                    {selectedSpan.error && (
                                      <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 font-mono text-xs text-destructive">
                                        {selectedSpan.error}
                                      </div>
                                    )}
                                  </TabsContent>

                                  <TabsContent value="input" className="mt-0">
                                    <SpanPayloadRenderer
                                      span={selectedSpan}
                                      data={selectedSpan.inputs}
                                      emptyLabel="No input payload captured for this span."
                                      viewMode={payloadViewMode}
                                      onViewModeChange={setPayloadViewMode}
                                    />
                                  </TabsContent>

                                  <TabsContent value="output" className="mt-0 space-y-3">
                                    {selectedSpan.error && (
                                      <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 font-mono text-xs text-destructive">
                                        {selectedSpan.error}
                                      </div>
                                    )}
                                    <SpanPayloadRenderer
                                      span={selectedSpan}
                                      data={selectedSpan.outputs}
                                      emptyLabel="No output payload captured for this span."
                                      viewMode={payloadViewMode}
                                      onViewModeChange={setPayloadViewMode}
                                    />
                                  </TabsContent>

                                  <TabsContent value="meta" className="mt-0">
                                    <SpanPayloadRenderer
                                      span={selectedSpan}
                                      data={{
                                        trace_id: selectedSpan.trace_id,
                                        span_id: selectedSpan.id,
                                        parent_span_id: selectedSpan.parent_span_id,
                                        seq: selectedSpan.seq,
                                        meta: selectedSpan.meta,
                                      }}
                                      emptyLabel="No metadata."
                                      viewMode={payloadViewMode}
                                      onViewModeChange={setPayloadViewMode}
                                    />
                                  </TabsContent>

                                  <TabsContent value="state" className="mt-0">
                                    <SpanPayloadRenderer
                                      span={{ ...selectedSpan, span_type: "state" }}
                                      data={traceDetail.graph_state}
                                      emptyLabel="No LangGraph state snapshot captured for this turn."
                                      viewMode={payloadViewMode}
                                      onViewModeChange={setPayloadViewMode}
                                    />
                                  </TabsContent>
                                </div>
                              </Tabs>
                            ) : (
                              <div className="text-xs text-muted-foreground">
                                Select a span from the waterfall to inspect details.
                              </div>
                            )}
                          </div>
                        </ResizablePanel>
                      </ResizablePanelGroup>
                    </div>
                  </>
                )
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
