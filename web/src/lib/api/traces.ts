import { API_V1 } from "./client";

export type SpanType = "chain" | "node" | "llm" | "tool" | "gate";

export interface TraceSpanOut {
  id: string;
  trace_id: string;
  parent_span_id: string | null;
  session_id: string;
  message_id: string | null;
  name: string;
  span_type: SpanType | string;
  status: string;
  model_name: string | null;
  started_at: string;
  ended_at: string | null;
  latency_ms: number | null;
  input_tokens: number;
  output_tokens: number;
  thinking_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  inputs: Record<string, unknown> | null;
  outputs: Record<string, unknown> | null;
  error: string | null;
  meta: Record<string, unknown> | null;
  seq: number;
}

export interface MessageTraceSummary {
  message_id: string;
  trace_id: string | null;
  span_count: number;
  llm_calls: number;
  tool_calls: number;
  error_count: number;
  total_latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  thinking_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  has_detailed_spans: boolean;
}

export interface MessageTraceDetail {
  message_id: string;
  session_id: string;
  trace_id: string | null;
  langsmith_url: string | null;
  summary: MessageTraceSummary;
  graph_state: Record<string, unknown> | null;
  spans: TraceSpanOut[];
  tool_calls: Record<string, unknown>[];
  events: Record<string, unknown>[];
}

async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_V1}${path}`);
  if (!res.ok) {
    const detail = await res.text().catch(() => res.statusText);
    throw new Error(`API ${res.status}: ${detail || res.statusText}`);
  }
  return (await res.json()) as T;
}

export function listSessionTraces(sessionId: string): Promise<MessageTraceSummary[]> {
  return fetchJson<MessageTraceSummary[]>(`/sessions/${encodeURIComponent(sessionId)}/traces`);
}

export function getMessageTrace(messageId: string): Promise<MessageTraceDetail> {
  return fetchJson<MessageTraceDetail>(`/messages/${encodeURIComponent(messageId)}/trace`);
}
