import type {
  Evidence,
  LiveCitation,
  Phase,
  PythonEvidence,
  SqlEvidence,
  TextEvidence,
  TraceEvent,
  TraceKind,
  TraceStatus,
  WebEvidence,
} from "@/lib/sim/types";

import type { BackendMessage, ChatStateResponse } from "./types";

const NODE_META: Record<string, { kind: TraceKind; label: string; phase: Phase }> = {
  prepare_turn: { kind: "memory", label: "Preparing context", phase: "memory" },
  dissect: { kind: "decompose", label: "Decomposing query", phase: "decomposing" },
  labeler: { kind: "resolve", label: "Classifying fragments", phase: "decomposing" },
  cache_matcher: { kind: "cache", label: "Checking semantic cache", phase: "memory" },
  before_planner_gate: { kind: "hitl", label: "Clarification check", phase: "awaiting_input" },
  planner: { kind: "resolve", label: "Planning retrieval", phase: "executing" },
  after_planner_gate: { kind: "hitl", label: "Plan review", phase: "awaiting_input" },
  orchestrator: { kind: "decompose", label: "Building execution waves", phase: "executing" },
  before_executor_gate: { kind: "hitl", label: "Execution approval", phase: "awaiting_input" },
  ontology: { kind: "resolve", label: "Resolving ontology concepts", phase: "executing" },
  executor: { kind: "sql", label: "Running tools", phase: "executing" },
  curator: { kind: "verify", label: "Synthesizing grounded answer", phase: "verifying" },
  cache_write: { kind: "cache", label: "Updating semantic cache", phase: "verifying" },
  finalize_turn: { kind: "verify", label: "Finalizing turn", phase: "done" },
};

export function progressToTrace(
  data: Record<string, unknown>,
  _seq: number,
): {
  phase?: Phase;
  event: TraceEvent;
} {
  const node = String(data.node ?? "agent");
  const statusRaw = String(data.status ?? "ok").toLowerCase();
  const meta = NODE_META[node] ?? {
    kind: "resolve" as TraceKind,
    label: node,
    phase: "executing" as Phase,
  };

  let status: TraceStatus = "ok";
  let displayStatus = "done";
  if (statusRaw === "started" || statusRaw === "matching" || statusRaw === "running") {
    status = "running";
    displayStatus = "started";
  } else if (statusRaw === "interrupted") {
    status = "warn";
    displayStatus = "waiting";
  } else if (statusRaw === "rejected" || statusRaw === "error" || statusRaw === "failed") {
    status = "error";
    displayStatus = "failed";
  } else if (statusRaw === "skipped") {
    status = "ok";
    displayStatus = "skipped";
  }

  const fragmentId =
    typeof data.fragment_id === "string" && data.fragment_id ? data.fragment_id : null;
  const hitSuffix =
    typeof data.hit_count === "number"
      ? ` (${data.hit_count} hit${data.hit_count === 1 ? "" : "s"})`
      : "";
  const ontMetrics = Array.isArray(data.metrics) ? (data.metrics as string[]) : [];
  const ontTags = Array.isArray(data.tags) ? (data.tags as string[]) : [];
  const ontSuffix =
    node === "ontology" && (ontMetrics.length > 0 || ontTags.length > 0)
      ? ` (${ontMetrics.length} metric${ontMetrics.length === 1 ? "" : "s"}, ${ontTags.length} tag${ontTags.length === 1 ? "" : "s"})`
      : "";
  const label = `${meta.label}${fragmentId ? ` · ${fragmentId}` : ""}${hitSuffix}${ontSuffix}`;

  const detail =
    statusRaw === "skipped" && data.force_refresh
      ? "Skipped semantic cache because Force Refresh is enabled."
      : node === "ontology" && ontMetrics.length > 0
        ? `Metrics: ${ontMetrics.join(", ")}${ontTags.length > 0 ? `\nTags: ${ontTags.slice(0, 6).join(", ")}` : ""}`
        : "";

  const now = Date.now();
  const stableId = fragmentId ? `live-${node}-${fragmentId}` : `live-${node}`;

  return {
    phase: statusRaw === "skipped" ? undefined : meta.phase,
    event: {
      id: stableId,
      kind: meta.kind,
      label,
      detail,
      latencyMs: typeof data.latency_ms === "number" ? data.latency_ms : 0,
      status,
      rawStatus: displayStatus,
      startedAt: status === "running" ? now : undefined,
      meta: data,
    },
  };
}

function sqlLiteral(val: unknown): string {
  if (val === null || val === undefined) return "NULL";
  if (typeof val === "number") return Number.isFinite(val) ? String(val) : "NULL";
  if (typeof val === "boolean") return val ? "TRUE" : "FALSE";
  return `'${String(val).replace(/'/g, "''")}'`;
}

export function formatSqlWithParams(
  sql: string,
  params?: Record<string, unknown>,
  limit?: number,
): string {
  if (!sql) return "";
  let out = sql.trim();

  if (params && typeof params === "object") {
    const keys = Object.keys(params).sort((a, b) => b.length - a.length);
    for (const k of keys) {
      const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(`:${escaped}\\b`, "g"), sqlLiteral(params[k]));
    }
  }
  if (typeof limit === "number") {
    out = out.replace(/:__limit\b/g, String(limit));
  }

  out = out
    .replace(
      /\s+\b(FROM|INNER JOIN|LEFT JOIN|RIGHT JOIN|FULL JOIN|WHERE|GROUP BY|HAVING|ORDER BY|LIMIT|OFFSET)\b/gi,
      "\n$1",
    )
    .replace(/\s+\b(AND|OR)\b/gi, "\n  $1")
    .replace(/^SELECT\s+/i, "SELECT\n  ")
    .replace(/,\s*(?=[a-zA-Z_][a-zA-Z0-9_.]*)/g, (match, offset, str: string) => {
      const before = str.slice(0, offset);
      const lastNewline = before.lastIndexOf("\n");
      const currentLine = before.slice(lastNewline + 1);
      if (
        /^\s{2}/.test(currentLine) &&
        !/\(/.test(currentLine.slice(currentLine.lastIndexOf(",") + 1))
      ) {
        return ",\n  ";
      }
      return match;
    });

  return out;
}

export function executionResultsToEvidence(results: Array<Record<string, unknown>>): Evidence[] {
  const out: Evidence[] = [];
  const usedIds = new Set<string>();
  const uniqueId = (prefix: string, rawId: string, idx: number) => {
    const base = `${prefix}-${rawId}`;
    if (!usedIds.has(base)) {
      usedIds.add(base);
      return base;
    }
    const fallback = `${base}-${idx}`;
    usedIds.add(fallback);
    return fallback;
  };

  results.forEach((res, idx) => {
    const id = String(res.fragment_id ?? `ev-${idx}`);
    const action = String(res.action ?? res.tool ?? "").toLowerCase();
    const output = res.output;
    const query = String(res.query ?? "");
    const summary = String(res.summary ?? "");

    if (action.includes("sql")) {
      const obj = (output && typeof output === "object" ? output : {}) as Record<string, unknown>;
      const rawRows = Array.isArray(obj.rows) ? obj.rows : [];
      const columns = Array.isArray(obj.columns)
        ? obj.columns.map(String)
        : rawRows[0] && typeof rawRows[0] === "object"
          ? Object.keys(rawRows[0] as Record<string, unknown>)
          : [];
      const rows: (string | number)[][] = rawRows.map((row) => {
        if (Array.isArray(row))
          return row.map((v) => (typeof v === "number" ? v : String(v ?? "")));
        if (row && typeof row === "object") {
          const rec = row as Record<string, unknown>;
          return columns.map((c) => {
            const v = rec[c];
            return typeof v === "number" ? v : String(v ?? "");
          });
        }
        return [String(row ?? "")];
      });

      const rawSql = String(obj.sql ?? query);
      const params =
        obj.params && typeof obj.params === "object"
          ? (obj.params as Record<string, unknown>)
          : undefined;
      const limitVal = typeof obj.limit === "number" ? obj.limit : undefined;
      const ontRaw =
        obj.ontology_matches && typeof obj.ontology_matches === "object"
          ? (obj.ontology_matches as SqlEvidence["ontologyMatches"])
          : undefined;
      const ev: SqlEvidence = {
        id: uniqueId("sql", id, idx),
        kind: "sql",
        title: summary || `SQL · ${id}`,
        query: formatSqlWithParams(rawSql, params, limitVal),
        latencyMs: typeof res.latency_ms === "number" ? res.latency_ms : 0,
        columns,
        ontologyMatches: ontRaw,
        rows,
      };
      out.push(ev);
      return;
    }

    if (action.includes("python") || action.includes("math") || action.includes("code")) {
      const obj = (output && typeof output === "object" ? output : {}) as Record<string, unknown>;
      const latencyMs =
        typeof obj.latency_ms === "number"
          ? obj.latency_ms
          : typeof res.latency_ms === "number"
            ? res.latency_ms
            : 0;
      const ev: PythonEvidence = {
        id: uniqueId("py", id, idx),
        kind: "python",
        title: summary || `Python · ${id}`,
        code: String(obj.code ?? query),
        latencyMs,
        sandboxId:
          typeof obj.sandbox_id === "string" && obj.sandbox_id ? obj.sandbox_id : undefined,
        exitCode: typeof obj.exit_code === "number" ? obj.exit_code : undefined,
        timedOut: typeof obj.timed_out === "boolean" ? obj.timed_out : undefined,
        variables: [],
        result: String(obj.stdout ?? obj.result ?? JSON.stringify(output ?? summary, null, 2)),
      };
      out.push(ev);
      return;
    }

    if (action.includes("web")) {
      const obj = (output && typeof output === "object" ? output : {}) as Record<string, unknown>;
      const items = Array.isArray(obj.results) ? obj.results : [];
      const scraped = Array.isArray(obj.scraped_pages) ? obj.scraped_pages : [];
      const hostOf = (url: string) => {
        try {
          return new URL(url).hostname.replace(/^www\./, "");
        } catch {
          return "";
        }
      };
      const ev: WebEvidence = {
        id: uniqueId("web", id, idx),
        kind: "web",
        title: summary || `Web search · ${id}`,
        query: String(obj.query ?? query),
        latencyMs: typeof res.latency_ms === "number" ? res.latency_ms : 0,
        results: items.map((it) => {
          const r = (it && typeof it === "object" ? it : {}) as Record<string, unknown>;
          const url = String(r.url ?? "");
          return {
            title: String(r.title ?? url ?? "Result"),
            url,
            publisher: String(r.publisher ?? r.source ?? hostOf(url)),
            date: String(r.published_at ?? r.date ?? ""),
            snippet: String(r.snippet ?? r.content ?? ""),
          };
        }),
        scrapedPages: scraped.map((p) => {
          const page = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
          return {
            url: String(page.url ?? ""),
            title: String(page.title ?? hostOf(String(page.url ?? ""))),
            markdown: String(page.markdown ?? ""),
            success: Boolean(page.success),
          };
        }),
      };
      out.push(ev);
      return;
    }

    const ev: TextEvidence = {
      id: uniqueId("txt", id, idx),
      kind: "text",
      title: summary || `${action || "Evidence"} · ${id}`,
      source: "TXT",
      latencyMs: 0,
      passages: [
        {
          company: "",
          ticker: "",
          adsh: "",
          form: "10-K",
          filed: "",
          section: summary || action || "Result",
          text: typeof output === "string" ? output : JSON.stringify(output ?? summary, null, 2),
          highlight: "",
        },
      ],
    };
    out.push(ev);
  });

  return out;
}

export function normalizeCitationLabels(
  citations: Array<Record<string, unknown>>,
): LiveCitation[] {
  return citations.map((c, idx) => ({
    id: typeof c.id === "number" ? c.id : idx + 1,
    fragmentId: typeof c.fragment_id === "string" && c.fragment_id ? c.fragment_id : undefined,
    source: typeof c.source === "string" && c.source ? c.source : undefined,
    adsh: typeof c.adsh === "string" && c.adsh ? c.adsh : undefined,
    tag: typeof c.tag === "string" && c.tag ? c.tag : undefined,
    snippet: typeof c.snippet === "string" && c.snippet ? c.snippet : undefined,
    label: String(c.label ?? c.title ?? c.source ?? c.adsh ?? `Source ${idx + 1}`),
    url: typeof c.url === "string" ? c.url : undefined,
  }));
}

export function evidenceKindToTab(kind: Evidence["kind"]): "sql" | "text" | "python" {
  return kind === "sql" ? "sql" : kind === "python" ? "python" : "text";
}

function inferKindFromSource(source?: string): Evidence["kind"] | null {
  if (!source) return null;
  const s = source.toLowerCase();
  if (s.includes("python") || s.includes("daytona") || s.includes("sandbox") || s.includes("code") || s.includes("math")) {
    return "python";
  }
  if (s.includes("web") || s.includes("ateve") || s.includes("crawl") || s.startsWith("http")) {
    return "web";
  }
  if (s.includes("sec") || s.includes("edgar") || s.includes("sql")) {
    return "sql";
  }
  if (s.includes("cache") || s.includes("memory") || s.includes("8-k") || s.includes("10-k")) {
    return "text";
  }
  return null;
}

function matchesFragmentId(evId: string, fragmentId: string): boolean {
  const escaped = fragmentId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`-(?:${escaped})(?:-\\d+)?$`).test(evId);
}

export function resolveEvidenceForCitation(
  cite: LiveCitation | undefined,
  n: number,
  evidence: Evidence[],
): { evidenceId: string | null; tab: "sql" | "text" | "python" } {
  if (evidence.length === 0) return { evidenceId: null, tab: "sql" };

  const expectedKind = inferKindFromSource(cite?.source) ?? (cite?.url ? "web" : null);
  const fragId = cite?.fragmentId;

  if (fragId && expectedKind) {
    const exact = evidence.find((e) => e.kind === expectedKind && matchesFragmentId(e.id, fragId));
    if (exact) return { evidenceId: exact.id, tab: evidenceKindToTab(exact.kind) };
  }
  if (fragId) {
    const byFrag = evidence.find((e) => matchesFragmentId(e.id, fragId));
    if (byFrag) return { evidenceId: byFrag.id, tab: evidenceKindToTab(byFrag.kind) };
  }
  if (expectedKind) {
    const byKind = evidence.find((e) => e.kind === expectedKind);
    if (byKind) return { evidenceId: byKind.id, tab: evidenceKindToTab(byKind.kind) };
  }
  if (n >= 1 && n <= evidence.length) {
    const byIdx = evidence[n - 1];
    if (byIdx) return { evidenceId: byIdx.id, tab: evidenceKindToTab(byIdx.kind) };
  }
  const fallback = evidence[0];
  return { evidenceId: fallback.id, tab: evidenceKindToTab(fallback.kind) };
}

export function backendMessageToUi(msg: BackendMessage) {
  if (msg.role === "user") {
    return {
      id: msg.id,
      role: "user" as const,
      text: msg.content ?? "",
      forceRefresh: false,
    };
  }
  const meta = (msg.chart_payload ?? {}) as Record<string, unknown>;
  const execResults = Array.isArray(meta.execution_results)
    ? (meta.execution_results as Array<Record<string, unknown>>)
    : [];
  const followUps = Array.isArray(meta.follow_up_suggestions)
    ? meta.follow_up_suggestions.map(String)
    : [];
  const citations = Array.isArray(msg.citations) ? normalizeCitationLabels(msg.citations) : [];
  const hasChartData =
    Array.isArray(meta.data) && meta.data.length > 0 && Array.isArray(meta.series);
  const usageRaw =
    meta.usage && typeof meta.usage === "object"
      ? (meta.usage as ChatStateResponse["usage"])
      : msg.token_count
        ? {
            input_tokens: 0,
            output_tokens: 0,
            total_tokens: msg.token_count,
            estimated_cost_usd: 0,
          }
        : null;

  return {
    id: msg.id,
    role: "assistant" as const,
    phase: "done" as Phase,
    fragments: [],
    cache: {},
    dagNodes: [],
    dag: {},
    trace: [],
    evidence: executionResultsToEvidence(execResults),
    text: msg.content ?? "",
    citationsVerified: citations.length > 0,
    response: null,
    approvalLog: [],
    totalMs: 0,
    liveCitations: citations,
    followUps,
    chartPayload: hasChartData ? meta : null,
    usage: usageRaw,
  };
}

export function completeToPatch(resp: ChatStateResponse) {
  return {
    text: resp.answer,
    phase: (resp.status === "aborted" ? "stopped" : "done") as Phase,
    evidence: executionResultsToEvidence(resp.execution_results ?? []),
    liveCitations: normalizeCitationLabels(resp.citations ?? []),
    followUps: resp.follow_up_suggestions ?? [],
    citationsVerified: (resp.citations ?? []).length > 0,
    chartPayload: resp.chart_payload ?? null,
    usage: resp.usage ?? null,
  };
}
