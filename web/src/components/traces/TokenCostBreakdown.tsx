import { ChevronRight } from "lucide-react";
import { useMemo } from "react";

import type { TraceSpanOut } from "@/lib/api/traces";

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

interface ModelRow {
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cost: number;
}

export function TokenCostBreakdown({
  spans,
  onSelectSpan,
}: {
  spans: TraceSpanOut[];
  onSelectSpan: (spanId: string) => void;
}) {
  const spanById = useMemo(() => {
    const map = new Map<string, TraceSpanOut>();
    for (const s of spans) map.set(s.id, s);
    return map;
  }, [spans]);

  const llmSpans = useMemo(() => spans.filter((s) => s.span_type === "llm"), [spans]);

  const { rows, totalCalls, totalIn, totalOut, totalThink, totalCost } = useMemo(() => {
    const byModel = new Map<string, ModelRow>();
    for (const s of llmSpans) {
      const model = s.model_name || s.name || "unknown";
      const cur = byModel.get(model) ?? {
        model,
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        cost: 0,
      };
      cur.calls += 1;
      cur.inputTokens += s.input_tokens || 0;
      cur.outputTokens += s.output_tokens || 0;
      cur.thinkingTokens += s.thinking_tokens || 0;
      cur.cost += s.estimated_cost_usd || 0;
      byModel.set(model, cur);
    }
    const sorted = Array.from(byModel.values()).sort((a, b) => b.cost - a.cost || b.calls - a.calls);
    return {
      rows: sorted,
      totalCalls: sorted.reduce((acc, r) => acc + r.calls, 0),
      totalIn: sorted.reduce((acc, r) => acc + r.inputTokens, 0),
      totalOut: sorted.reduce((acc, r) => acc + r.outputTokens, 0),
      totalThink: sorted.reduce((acc, r) => acc + r.thinkingTokens, 0),
      totalCost: sorted.reduce((acc, r) => acc + r.cost, 0),
    };
  }, [llmSpans]);

  if (llmSpans.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-background/40 p-8 text-center text-xs text-muted-foreground">
        No LLM calls captured for this run.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-border bg-background/40 px-4 py-3 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Estimated usage, not billing.</span>{" "}
        Calculated from captured token metadata and configured per-model pricing. Totals count each
        model call once.
      </div>

      {/* Usage by model table */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold tracking-wide text-foreground">Usage by model</h3>
        <div className="overflow-x-auto rounded-xl border border-border bg-background/40">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">Model</th>
                <th className="px-3 py-2.5 font-medium">Calls</th>
                <th className="px-3 py-2.5 font-medium">Input tokens</th>
                <th className="px-3 py-2.5 font-medium">Output tokens</th>
                <th className="px-3 py-2.5 font-medium">Thinking</th>
                <th className="px-3 py-2.5 font-medium">Cost</th>
                <th className="w-48 px-4 py-2.5 font-medium">Cost share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border font-mono">
              {rows.map((row) => {
                const sharePct = totalCost > 0 ? (row.cost / totalCost) * 100 : 0;
                return (
                  <tr key={row.model} className="hover:bg-muted/25">
                    <td className="px-4 py-3 font-medium text-amber-600 dark:text-amber-400">
                      {row.model}
                    </td>
                    <td className="tnum px-3 py-3 text-foreground">{row.calls}</td>
                    <td className="tnum px-3 py-3 text-foreground">
                      {formatTokens(row.inputTokens)}
                    </td>
                    <td className="tnum px-3 py-3 text-foreground">
                      {formatTokens(row.outputTokens)}
                    </td>
                    <td className="tnum px-3 py-3 text-muted-foreground">
                      {formatTokens(row.thinkingTokens)}
                    </td>
                    <td className="tnum px-3 py-3 text-foreground">{formatCost(row.cost)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-amber-500/85"
                            style={{ width: `${Math.max(sharePct > 0 ? 2 : 0, sharePct)}%` }}
                          />
                        </div>
                        <span className="tnum w-11 text-right text-[11px] text-muted-foreground">
                          {sharePct.toFixed(1)}%
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t border-border bg-muted/30 font-mono text-xs font-semibold">
              <tr>
                <td className="px-4 py-2.5 font-sans text-foreground">Total</td>
                <td className="tnum px-3 py-2.5 text-foreground">{totalCalls}</td>
                <td className="tnum px-3 py-2.5 text-foreground">{formatTokens(totalIn)}</td>
                <td className="tnum px-3 py-2.5 text-foreground">{formatTokens(totalOut)}</td>
                <td className="tnum px-3 py-2.5 text-muted-foreground">
                  {formatTokens(totalThink)}
                </td>
                <td className="tnum px-3 py-2.5 text-foreground">{formatCost(totalCost)}</td>
                <td className="px-4 py-2.5" />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Individual model calls */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold tracking-wide text-foreground">
          Individual model calls
        </h3>
        <div className="space-y-2">
          {llmSpans.map((span) => {
            const parent = span.parent_span_id ? spanById.get(span.parent_span_id) : null;
            return (
              <button
                key={span.id}
                type="button"
                onClick={() => onSelectSpan(span.id)}
                className="flex w-full cursor-pointer items-center justify-between gap-4 rounded-xl border border-border bg-background/40 px-4 py-3 text-left transition-colors hover:border-primary/40 hover:bg-muted/40"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                    <span className="font-medium text-foreground">
                      {span.model_name || span.name}
                    </span>
                    {parent && (
                      <span className="text-[11px] text-muted-foreground">· {parent.name}</span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-4 font-mono text-xs">
                  <span className="tnum text-muted-foreground">{formatMs(span.latency_ms)}</span>
                  <span className="tnum text-foreground">
                    {formatTokens(span.total_tokens)} tok
                  </span>
                  <span className="tnum text-foreground">
                    {formatCost(span.estimated_cost_usd)}
                  </span>
                  <ChevronRight className="size-3.5 text-muted-foreground" />
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
