import { MarkdownContent } from "@/components/workspace/MarkdownContent";
import type { TraceSpanOut } from "@/lib/api/traces";

import { type PayloadViewMode, SpanPayloadRenderer } from "./SpanPayloadRenderer";

export function RunInputOutputTab({
  userQuery,
  agentResponse,
  graphState,
  anchorSpan,
  viewMode,
  onViewModeChange,
}: {
  userQuery: string;
  agentResponse: string;
  graphState: Record<string, unknown> | null;
  anchorSpan: TraceSpanOut | null;
  viewMode: PayloadViewMode;
  onViewModeChange: (mode: PayloadViewMode) => void;
}) {
  const syntheticSpan: TraceSpanOut = anchorSpan
    ? { ...anchorSpan, span_type: "state" }
    : {
        id: "graph-state",
        trace_id: "state",
        parent_span_id: null,
        session_id: "",
        message_id: null,
        name: "graph_state",
        span_type: "state",
        status: "ok",
        model_name: null,
        started_at: new Date().toISOString(),
        ended_at: null,
        latency_ms: 0,
        input_tokens: 0,
        output_tokens: 0,
        thinking_tokens: 0,
        total_tokens: 0,
        estimated_cost_usd: 0,
        inputs: null,
        outputs: graphState,
        error: null,
        meta: null,
        seq: 0,
      };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-border bg-background/40 p-4">
          <div className="mb-2 font-mono text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
            Run input (User query)
          </div>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
            {userQuery || "—"}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-background/40 p-4">
          <div className="mb-2 font-mono text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
            Run output (Agent response)
          </div>
          <div className="text-sm leading-relaxed">
            <MarkdownContent text={agentResponse || "_No response content_"} />
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-background/40 p-4">
        <div className="mb-3 font-mono text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
          Final LangGraph state snapshot
        </div>
        <SpanPayloadRenderer
          span={syntheticSpan}
          data={graphState}
          emptyLabel="No LangGraph state snapshot captured for this run."
          viewMode={viewMode}
          onViewModeChange={onViewModeChange}
        />
      </div>
    </div>
  );
}
