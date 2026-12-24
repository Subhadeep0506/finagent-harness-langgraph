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
  GitBranch,
  Layers,
  Moon,
  Search,
  Sparkles,
  Sun,
  Wrench,
  X,
  Zap,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

import { RunInputOutputTab } from "./RunInputOutputTab";
import { type PayloadViewMode, SpanPayloadRenderer } from "./SpanPayloadRenderer";
import { TokenCostBreakdown } from "./TokenCostBreakdown";

type SpanFilter = "all" | "llm" | "tool" | "node" | "error";
type RunTab = "waterfall" | "breakdown" | "io";

interface ConversationRun {
  index: number;
  userMessage: BackendMessage | null;
  assistantMessage: BackendMessage;
  summary: MessageTraceSummary | null;
}

interface SpanNode {
  span: TraceSpanOut;
  children: SpanNode[];
  rolledUpTokens: number;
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

function computeRolledUp(node: SpanNode): number {
  const childSum = node.children.reduce((acc, c) => acc + computeRolledUp(c), 0);
  node.rolledUpTokens = (node.span.total_tokens || 0) + childSum;
  return node.rolledUpTokens;
}

function buildSpanTree(spans: TraceSpanOut[]): SpanNode[] {
  const map = new Map<string, SpanNode>();
  const roots: SpanNode[] = [];
  for (const s of spans) {
    map.set(s.id, { span: s, children: [], rolledUpTokens: s.total_tokens || 0 });
  }
  for (const s of spans) {
    const node = map.get(s.id)!;
    if (s.parent_span_id && map.has(s.parent_span_id)) {
      map.get(s.parent_span_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  for (const r of roots) computeRolledUp(r);
  return roots;
}

function pruneInternalNodes(nodes: SpanNode[], depth = 0): SpanNode[] {
  const out: SpanNode[] = [];
  for (const node of nodes) {
    const prunedChildren = pruneInternalNodes(node.children, depth + 1);
    if (isInternalWrapper(node.span, depth === 0)) {
      out.push(...prunedChildren);
    } else {
      const rebuilt: SpanNode = { span: node.span, children: prunedChildren, rolledUpTokens: 0 };
      computeRolledUp(rebuilt);
      out.push(rebuilt);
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
        bar: "bg-amber-500/85",
        badge: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300",
        icon: <Sparkles className="size-3" />,
      };
    case "tool":
      return {
        bar: "bg-sky-500/85",
        badge: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
        icon: <Wrench className="size-3" />,
      };
    case "gate":
      return {
        bar: "bg-violet-500/80",
        badge: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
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
        bar: "bg-slate-400/70",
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

function KpiCard({
  label,
  value,
  subtitle,
  icon,
  compact = false,
}: {
  label: string;
  value: string;
  subtitle: string;
  icon: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border bg-background/40",
        compact ? "px-3.5 py-2" : "p-4",
      )}
    >
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>{label}</span>
        <span className="text-muted-foreground/80">{icon}</span>
      </div>
      <div className="mt-1 flex items-baseline justify-between gap-2">
        <div
          className={cn(
            "tnum font-mono font-semibold tracking-tight text-foreground",
            compact ? "text-base" : "text-2xl",
          )}
        >
          {value}
        </div>
        <div className={cn("truncate text-[10.5px] text-muted-foreground", compact && "text-right")}>
          {subtitle}
        </div>
      </div>
    </div>
  );
}

export function TracesPage() {
  const settings = useStore((s) => s.settings);
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);

  const [sessions, setSessions] = useState<BackendSession[]>([]);
  const [search, setSearch] = useState("");
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<BackendMessage[]>([]);
  const [summaries, setSummaries] = useState<Record<string, MessageTraceSummary>>({});
  const [loadingSession, setLoadingSession] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeRun, setActiveRun] = useState<ConversationRun | null>(null);
  const [traceDetail, setTraceDetail] = useState<MessageTraceDetail | null>(null);
  const [loadingTrace, setLoadingTrace] = useState(false);
  const [runTab, setRunTab] = useState<RunTab>("waterfall");
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);
  const [spanFilter, setSpanFilter] = useState<SpanFilter>("all");
  const [showInternal, setShowInternal] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [payloadViewMode, setPayloadViewMode] = useState<PayloadViewMode>("rendered");

  useEffect(() => {
    void useStore.persist.rehydrate();
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  const initials = settings.name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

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
    setActiveRun(null);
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

  const conversationRuns = useMemo<ConversationRun[]>(() => {
    const runs: ConversationRun[] = [];
    let pendingUser: BackendMessage | null = null;
    for (const msg of messages) {
      if (msg.role === "user") {
        pendingUser = msg;
      } else {
        runs.push({
          index: runs.length + 1,
          userMessage: pendingUser,
          assistantMessage: msg,
          summary: summaries[msg.id] ?? null,
        });
        pendingUser = null;
      }
    }
    return runs;
  }, [messages, summaries]);

  const openRunTrace = (run: ConversationRun) => {
    setActiveRun(run);
    setRunTab("waterfall");
    setLoadingTrace(true);
    setSpanFilter("all");
    setCollapsed(new Set());
    getMessageTrace(run.assistantMessage.id)
      .then((detail) => {
        setTraceDetail(detail);
        setSelectedSpanId(detail.spans[0]?.id ?? null);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoadingTrace(false));
  };

  const closeRunTrace = () => {
    setActiveRun(null);
    setTraceDetail(null);
    setSelectedSpanId(null);
  };

  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sessions, search]);

  const sessionTotals = useMemo(() => {
    const vals = Object.values(summaries);
    return {
      runs: conversationRuns.length,
      totalLatency: vals.reduce((acc, v) => acc + v.total_latency_ms, 0),
      tokens: vals.reduce((acc, v) => acc + v.total_tokens, 0),
      cost: vals.reduce((acc, v) => acc + v.estimated_cost_usd, 0),
    };
  }, [conversationRuns.length, summaries]);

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

  const timeTicks = useMemo(
    () => [0, 0.25, 0.5, 0.75, 1].map((f) => formatMs(timeBounds.totalMs * f)),
    [timeBounds.totalMs],
  );

  const distinctModels = useMemo(() => {
    const set = new Set<string>();
    for (const s of traceDetail?.spans ?? []) {
      if (s.span_type === "llm") set.add(s.model_name || s.name);
    }
    return set.size;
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
    <div className="flex h-screen w-screen gap-3 overflow-hidden bg-background p-3 text-foreground">
      {/* Floating Left Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col overflow-hidden">
        <div className="px-2 pt-1 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="grid size-8 place-items-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-500">
              <Activity className="size-4" />
            </div>
            <div>
              <div className="text-sm font-semibold leading-tight tracking-tight">Provenance</div>
              <div className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-muted-foreground">
                Observability
              </div>
            </div>
          </div>

          <Link
            to="/app"
            className="mt-3.5 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            Back to research
          </Link>

          <div className="mt-3 flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-600 dark:text-amber-300">
            <span className="flex items-center gap-2">
              <Activity className="size-3.5" />
              Traceability
            </span>
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase">
              OPS
            </span>
          </div>
        </div>

        <div className="px-2 pb-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search sessions..."
              className="h-8 rounded-lg bg-card pl-8 text-xs"
            />
          </div>
        </div>

        <div className="px-3 pt-2 pb-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Sessions
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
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
                        "flex w-full cursor-pointer flex-col rounded-xl border px-3 py-2.5 text-left transition-colors",
                        active
                          ? "border-border bg-card text-foreground shadow-sm"
                          : "border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground",
                      )}
                    >
                      <span className="line-clamp-2 text-[12.5px] font-medium leading-snug">
                        {sess.title}
                      </span>
                      <span className="mt-1 font-mono text-[10px] text-muted-foreground">
                        {new Date(sess.updated_at || sess.created_at).toLocaleString()}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Real user profile footer */}
        <div className="mt-auto border-t border-border/60 px-2 pt-3 pb-1">
          <div className="flex items-center gap-2.5 rounded-lg px-1.5 py-1">
            <div className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary font-mono text-xs font-semibold">
              {initials || "U"}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12.5px] font-medium">{settings.name}</div>
              <div className="truncate text-[10.5px] text-muted-foreground">{settings.email}</div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Floating Rounded Card */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        {/* Top Breadcrumb Bar */}
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border px-6 py-3">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            {activeRun ? (
              <>
                <button
                  type="button"
                  onClick={closeRunTrace}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ArrowLeft className="size-3.5" />
                  Session
                </button>
                <ChevronRight className="size-3.5 text-muted-foreground" />
                <span className="font-semibold text-foreground">Run trace</span>
              </>
            ) : (
              <>
                <span className="text-muted-foreground">Agent ops</span>
                <ChevronRight className="size-3.5 text-muted-foreground" />
                <span className="font-semibold text-foreground">Traceability</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {activeRun && traceDetail ? (
              <>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-medium uppercase",
                    traceDetail.summary.error_count > 0
                      ? statusBadgeStyle("error")
                      : statusBadgeStyle("ok"),
                  )}
                >
                  {traceDetail.summary.error_count > 0 ? "Error" : "OK"}
                </span>
                {traceDetail.trace_id && (
                  <CopyButton value={traceDetail.trace_id} label={traceDetail.trace_id.slice(0, 10)} />
                )}
              </>
            ) : (
              <Badge
                variant="outline"
                className="border-emerald-500/30 bg-emerald-500/10 font-mono text-[10px] font-medium uppercase text-emerald-700 dark:text-emerald-300"
              >
                Live Postgres
              </Badge>
            )}

            <Button
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground hover:text-foreground"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              aria-label="Toggle theme"
            >
              {theme === "dark" ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
            </Button>
          </div>
        </header>

        {error && (
          <div className="mx-6 mt-4 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertCircle className="size-4 shrink-0" />
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => setError(null)} className="cursor-pointer">
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {/* VIEW 1: Session Detail */}
        {!activeRun && (
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
            <div className="mx-auto max-w-5xl space-y-6">
              <div>
                <div className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                  <Layers className="size-3" />
                  Research session
                  {activeSession && (
                    <>
                      <span>/</span>
                      <span className="normal-case">{activeSession.id.slice(0, 12)}</span>
                    </>
                  )}
                </div>
                <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-foreground">
                  {activeSession?.title ?? "Agent Ops & Traceability"}
                </h1>
                <p className="mt-1 text-xs text-muted-foreground">
                  Follow a question from intent to evidence to grounded answer.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard
                  label="Agent runs"
                  value={String(sessionTotals.runs).padStart(2, "0")}
                  subtitle={`${sessionTotals.runs} finished · this session`}
                  icon={<GitBranch className="size-3.5" />}
                />
                <KpiCard
                  label="Total latency"
                  value={formatMs(sessionTotals.totalLatency)}
                  subtitle="Sum of run wall times"
                  icon={<Clock className="size-3.5" />}
                />
                <KpiCard
                  label="Total tokens"
                  value={formatTokens(sessionTotals.tokens)}
                  subtitle="Model input + output"
                  icon={<Zap className="size-3.5" />}
                />
                <KpiCard
                  label="Total cost · est."
                  value={formatCost(sessionTotals.cost)}
                  subtitle="Configured model pricing"
                  icon={<Coins className="size-3.5" />}
                />
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-foreground">Conversation runs</h2>
                    <Badge variant="secondary" className="h-5 font-mono text-[10.5px]">
                      {conversationRuns.length}
                    </Badge>
                  </div>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Chronological
                  </span>
                </div>

                {loadingSession ? (
                  <div className="rounded-xl border border-border bg-background/40 py-12 text-center text-xs text-muted-foreground">
                    Loading session runs...
                  </div>
                ) : conversationRuns.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border bg-background/40 py-12 text-center text-xs text-muted-foreground">
                    No runs recorded in this session yet.
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {conversationRuns.map((run) => {
                      const s = run.summary;
                      const hasErr = (s?.error_count ?? 0) > 0;
                      return (
                        <div
                          key={run.assistantMessage.id}
                          className="rounded-xl border border-border bg-background/40 p-5 transition-colors hover:border-border/80"
                        >
                          <div className="mb-3 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
                              <span>{String(run.index).padStart(2, "0")}</span>
                              {s?.trace_id && (
                                <span className="truncate">{s.trace_id.slice(0, 14)}</span>
                              )}
                            </div>
                            <span
                              className={cn(
                                "inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium uppercase",
                                hasErr ? statusBadgeStyle("error") : statusBadgeStyle("ok"),
                              )}
                            >
                              {hasErr ? `${s?.error_count} Error` : "OK"}
                            </span>
                          </div>

                          <div className="space-y-3">
                            <div>
                              <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                                User query
                              </div>
                              <p className="whitespace-pre-wrap text-sm font-medium text-foreground">
                                {run.userMessage?.content ?? "—"}
                              </p>
                            </div>

                            <div>
                              <div className="mb-1 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-amber-600 dark:text-amber-400">
                                <Activity className="size-3" />
                                Agent response
                              </div>
                              <div className="line-clamp-4 text-sm leading-relaxed text-muted-foreground">
                                <MarkdownContent
                                  text={run.assistantMessage.content || "_No response content_"}
                                />
                              </div>
                            </div>
                          </div>

                          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
                            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-muted-foreground">
                              {s ? (
                                <>
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="size-3" />
                                    {formatMs(s.total_latency_ms)}
                                  </span>
                                  <span>{formatTokens(s.total_tokens)} tokens</span>
                                  <span>{s.span_count} spans</span>
                                  <span>{formatCost(s.estimated_cost_usd)}</span>
                                  {!s.has_detailed_spans && (
                                    <Badge variant="secondary" className="h-4 text-[9.5px]">
                                      Legacy
                                    </Badge>
                                  )}
                                </>
                              ) : (
                                <span>No telemetry captured</span>
                              )}
                            </div>

                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 gap-1.5 rounded-lg text-xs"
                              onClick={() => openRunTrace(run)}
                            >
                              <GitBranch className="size-3.5" />
                              View trace
                              <ChevronRight className="size-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* VIEW 2: Full-width Run Trace */}
        {activeRun && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Run Header + compact 4 KPI cards */}
            <div className="shrink-0 space-y-2.5 border-b border-border px-5 pt-3 pb-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <GitBranch className="size-4 shrink-0 text-amber-500" />
                  <h1 className="truncate font-mono text-sm font-semibold tracking-tight text-foreground">
                    {traceDetail?.trace_id ?? "Loading trace..."}
                  </h1>
                  <span className="hidden truncate text-xs text-muted-foreground md:inline">
                    · {activeRun.userMessage?.content ?? activeSession?.title ?? ""}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {traceDetail?.langsmith_url && (
                    <a
                      href={traceDetail.langsmith_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11px] text-primary hover:bg-muted/50"
                    >
                      Open in LangSmith
                      <ExternalLink className="size-3" />
                    </a>
                  )}
                  <Badge
                    variant="outline"
                    className="h-5 font-mono text-[10px] uppercase text-muted-foreground"
                  >
                    {traceDetail?.summary.has_detailed_spans ? "Recorded trace" : "Legacy trace"}
                  </Badge>
                </div>
              </div>

              {traceDetail && (
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                  <KpiCard
                    compact
                    label="Wall time"
                    value={formatMs(traceDetail.summary.total_latency_ms)}
                    subtitle={`${traceDetail.summary.span_count} spans`}
                    icon={<Clock className="size-3" />}
                  />
                  <KpiCard
                    compact
                    label="Tokens"
                    value={formatTokens(traceDetail.summary.total_tokens)}
                    subtitle={`${formatTokens(traceDetail.summary.input_tokens)} in / ${formatTokens(traceDetail.summary.output_tokens)} out`}
                    icon={<Zap className="size-3" />}
                  />
                  <KpiCard
                    compact
                    label="Model / tool calls"
                    value={`${traceDetail.summary.llm_calls} / ${traceDetail.summary.tool_calls}`}
                    subtitle={
                      traceDetail.summary.thinking_tokens > 0
                        ? `${formatTokens(traceDetail.summary.thinking_tokens)} think`
                        : "Captured"
                    }
                    icon={<GitBranch className="size-3" />}
                  />
                  <KpiCard
                    compact
                    label="Cost · est."
                    value={formatCost(traceDetail.summary.estimated_cost_usd)}
                    subtitle={`${distinctModels} model${distinctModels === 1 ? "" : "s"}`}
                    icon={<Coins className="size-3" />}
                  />
                </div>
              )}

              {/* 3 Top-level Run Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-muted/40 p-1">
                  {(
                    [
                      { id: "waterfall", label: "Trace waterfall", icon: <Layers className="size-3.5" /> },
                      {
                        id: "breakdown",
                        label: "Token & cost breakdown",
                        icon: <Coins className="size-3.5" />,
                      },
                      { id: "io", label: "Run input / output", icon: <Cpu className="size-3.5" /> },
                    ] as { id: RunTab; label: string; icon: React.ReactNode }[]
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setRunTab(t.id)}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                        runTab === t.id
                          ? "bg-primary/15 text-foreground ring-1 ring-inset ring-primary/45 shadow-sm"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      {t.icon}
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {loadingTrace ? (
              <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                Loading execution trace...
              </div>
            ) : !traceDetail ? null : runTab === "breakdown" ? (
              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                <TokenCostBreakdown
                  spans={traceDetail.spans}
                  onSelectSpan={(id) => {
                    setSelectedSpanId(id);
                    setRunTab("waterfall");
                  }}
                />
              </div>
            ) : runTab === "io" ? (
              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                <RunInputOutputTab
                  userQuery={activeRun.userMessage?.content ?? ""}
                  agentResponse={activeRun.assistantMessage.content ?? ""}
                  graphState={traceDetail.graph_state}
                  anchorSpan={selectedSpan}
                  viewMode={payloadViewMode}
                  onViewModeChange={setPayloadViewMode}
                />
              </div>
            ) : traceDetail.spans.length === 0 ? (
              <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
                No spans recorded for this message yet.
              </div>
            ) : (
              /* TAB 1: Trace Waterfall */
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
                <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-border bg-background/30">
                  <ResizablePanelGroup orientation="horizontal">
                    {/* Left: Span Tree + Zoomable Timeline */}
                    <ResizablePanel defaultSize={60} minSize={34} className="min-w-0">
                      <div className="flex h-full flex-col overflow-hidden">
                        {/* Waterfall toolbar */}
                        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2">
                          <div className="flex flex-wrap items-center gap-3 text-[11px]">
                            <span className="font-semibold text-foreground">
                              Span tree{" "}
                              <span className="font-mono font-normal text-muted-foreground">
                                {visibleRows.length}/{traceDetail.summary.span_count}
                              </span>
                            </span>
                            <div className="hidden items-center gap-2.5 text-muted-foreground sm:flex">
                              <span className="inline-flex items-center gap-1">
                                <span className="size-2 rounded-sm bg-amber-500" /> LLM
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <span className="size-2 rounded-sm bg-sky-500" /> Tool
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <span className="size-2 rounded-sm bg-emerald-500" /> Node
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <span className="size-2 rounded-sm bg-violet-500" /> Gate
                              </span>
                            </div>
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

                            <Select
                              value={spanFilter}
                              onValueChange={(v) => setSpanFilter(v as SpanFilter)}
                            >
                              <SelectTrigger className="h-7 w-28 text-[11px]" aria-label="Filter spans">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="all" className="text-xs">
                                  All spans
                                </SelectItem>
                                <SelectItem value="llm" className="text-xs">
                                  LLM
                                </SelectItem>
                                <SelectItem value="tool" className="text-xs">
                                  Tools
                                </SelectItem>
                                <SelectItem value="node" className="text-xs">
                                  Nodes
                                </SelectItem>
                                <SelectItem value="error" className="text-xs">
                                  Errors
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        {/* Time axis header */}
                        <div className="flex shrink-0 items-center border-b border-border bg-muted/25 px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                          <div className="w-[46%] shrink-0">Span / tokens</div>
                          <div className="flex flex-1 items-center justify-between px-2">
                            {timeTicks.map((tick, i) => (
                              <span key={i}>{tick}</span>
                            ))}
                          </div>
                          <div className="w-16 shrink-0 text-right">Time</div>
                        </div>

                        {/* Scrollable tree rows */}
                        <div className="min-h-0 flex-1 overflow-auto p-1.5">
                          <div>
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
                                1.2,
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
                                    "flex cursor-pointer items-center rounded-md border-l-2 pr-2 transition-colors",
                                    isSelected
                                      ? "border-l-primary bg-primary/15 ring-1 ring-inset ring-primary/50"
                                      : "border-l-transparent hover:bg-muted/60",
                                  )}
                                >
                                  {/* Left span name + guide lines */}
                                  <div className="flex w-[46%] shrink-0 items-stretch">
                                    <div className="flex shrink-0 items-stretch pl-1">
                                      {ancestorsHaveNext.map((hasNext, idx) => (
                                        <div key={idx} className="relative w-3.5 shrink-0">
                                          {hasNext && (
                                            <span className="absolute top-0 bottom-0 left-1/2 w-[1.5px] -translate-x-1/2 bg-muted-foreground/45" />
                                          )}
                                        </div>
                                      ))}
                                      {depth > 0 && (
                                        <div className="relative w-3.5 shrink-0">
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

                                    <div className="flex min-w-0 flex-1 items-center gap-1 py-2 pr-2">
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
                                          "inline-flex shrink-0 items-center rounded border p-0.5",
                                          style.badge,
                                        )}
                                        title={s.span_type}
                                      >
                                        {style.icon}
                                      </span>
                                      <span className="truncate text-xs font-medium">{s.name}</span>
                                      {s.status === "error" && (
                                        <AlertCircle className="size-3 shrink-0 text-destructive" />
                                      )}
                                      {node.rolledUpTokens > 0 && (
                                        <span className="tnum ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">
                                          {formatTokens(node.rolledUpTokens)}
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {/* Gantt bar */}
                                  <div className="flex-1 px-2">
                                    <div className="relative h-2.5 overflow-hidden rounded-sm bg-muted/60">
                                      <div
                                        className={cn(
                                          "absolute top-0 h-full rounded-sm",
                                          style.bar,
                                        )}
                                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                      />
                                    </div>
                                  </div>

                                  {/* Duration */}
                                  <div className="tnum w-16 shrink-0 text-right font-mono text-[10.5px] text-muted-foreground">
                                    {formatMs(s.latency_ms)}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        <div className="shrink-0 border-t border-border bg-muted/20 px-3.5 py-1.5 text-[10.5px] text-muted-foreground">
                          Parent durations overlap child durations. Parallel branches share a start
                          time. Tokens on parents are rolled up.
                        </div>
                      </div>
                    </ResizablePanel>

                    <ResizableHandle withHandle />

                    {/* Right: Selected Span Inspector */}
                    <ResizablePanel defaultSize={40} minSize={28} className="min-w-0">
                      <div className="flex h-full min-w-0 flex-col overflow-hidden bg-card p-4">
                        {selectedSpan ? (
                          <Tabs defaultValue="overview" className="flex min-h-0 flex-1 flex-col">
                            {/* Row 1: Full name + type + status */}
                            <div className="mb-3 space-y-2">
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

                              {/* Row 2: Single-row tabs */}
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
                                  <div className="rounded-lg border border-border bg-background/40 p-3">
                                    <div className="text-[10.5px] text-muted-foreground">
                                      Duration
                                    </div>
                                    <div className="tnum mt-1 font-mono text-sm font-semibold">
                                      {formatMs(selectedSpan.latency_ms)}
                                    </div>
                                  </div>
                                  <div className="rounded-lg border border-border bg-background/40 p-3">
                                    <div className="text-[10.5px] text-muted-foreground">
                                      Start offset
                                    </div>
                                    <div className="tnum mt-1 font-mono text-sm font-semibold">
                                      +
                                      {formatMs(
                                        Math.max(
                                          0,
                                          new Date(selectedSpan.started_at).getTime() -
                                            timeBounds.minStart,
                                        ),
                                      )}
                                    </div>
                                  </div>
                                  <div className="rounded-lg border border-border bg-background/40 p-3">
                                    <div className="text-[10.5px] text-muted-foreground">
                                      Tokens (In / Out / Think)
                                    </div>
                                    <div className="tnum mt-1 font-mono text-sm font-semibold">
                                      {formatTokens(selectedSpan.input_tokens)} /{" "}
                                      {formatTokens(selectedSpan.output_tokens)} /{" "}
                                      {formatTokens(selectedSpan.thinking_tokens)}
                                    </div>
                                  </div>
                                  <div className="rounded-lg border border-border bg-background/40 p-3">
                                    <div className="text-[10.5px] text-muted-foreground">
                                      Est. Cost
                                    </div>
                                    <div className="tnum mt-1 font-mono text-sm font-semibold">
                                      {formatCost(selectedSpan.estimated_cost_usd)}
                                    </div>
                                  </div>
                                </div>

                                <div className="space-y-1.5 rounded-lg border border-border bg-background/40 p-3 font-mono text-[11px]">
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
                                    <span className="shrink-0 text-muted-foreground">Span ID:</span>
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
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
