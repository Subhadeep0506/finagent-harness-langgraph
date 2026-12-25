// Event and data shapes mirror the future SSE contract from the agent backend.
export type Intent = "STRUCTURED_SQL" | "UNSTRUCTURED_RAG" | "COMPUTE_MATH" | "WEB_CATALYST";
export type Volatility = "IMMUTABLE_HISTORICAL" | "ROLLING_WINDOW";
export type CacheStatus = "hit" | "miss";
export type StepState = "pending" | "running" | "done";
export type FilingType = "10-K" | "10-Q" | "8-K";

export interface Company {
  ticker: string;
  name: string;
  cik: string;
  sector: "Regional Banks" | "Software" | "Technology";
}

export interface Fragment {
  id: string;
  text: string;
  intent: Intent;
  dependsOn: string[];
  cacheKey: string;
  volatility: Volatility;
}

export interface DagNode {
  id: string;
  label: string;
  dependsOn: string[];
  fragmentId?: string;
}

export type TraceKind =
  | "decompose"
  | "resolve"
  | "memory"
  | "cache"
  | "sql"
  | "rag"
  | "web"
  | "python"
  | "verify"
  | "hitl";
export type TraceStatus = "running" | "ok" | "warn" | "error";

export interface TraceEvent {
  id: string;
  kind: TraceKind;
  label: string;
  detail: string;
  latencyMs: number;
  status: TraceStatus;
  nodeId?: string;
  evidenceId?: string;
  startedAt?: number;
  rawStatus?: string;
  meta?: Record<string, unknown>;
}

export interface SqlEvidence {
  id: string;
  kind: "sql";
  title: string;
  query: string;
  latencyMs: number;
  columns: string[];
  definitions?: { tag: string; definition: string }[];
  ontologyMatches?: {
    metrics?: string[];
    components?: string[];
    tags?: string[];
    sectors?: string[];
    incidents?: string[];
  };
  rows: (string | number)[][];
}

export interface TextPassage {
  company: string;
  ticker: string;
  adsh: string;
  form: FilingType;
  filed: string;
  section: string;
  text: string;
  highlight: string;
}

export interface TextEvidence {
  id: string;
  kind: "text";
  title: string;
  source: "TXT" | "8-K";
  latencyMs: number;
  passages: TextPassage[];
}

export interface WebResult {
  title: string;
  url: string;
  publisher: string;
  date: string;
  snippet: string;
}

export interface WebEvidence {
  id: string;
  kind: "web";
  title: string;
  query: string;
  latencyMs: number;
  results: WebResult[];
  scrapedPages?: { url: string; title: string; markdown: string; success: boolean }[];
}

export interface PythonEvidence {
  id: string;
  kind: "python";
  title: string;
  code: string;
  latencyMs: number;
  sandboxId?: string;
  exitCode?: number;
  timedOut?: boolean;
  variables: { name: string; value: string }[];
  result: string;
}

export type Evidence = SqlEvidence | TextEvidence | WebEvidence | PythonEvidence;

export type ValueFormat = "usd" | "pct" | "ratio" | "months";

export interface TableRow {
  id: string;
  ticker: string;
  name: string;
  values: number[];
  delta: number;
  series: number[];
}

export interface ResponsePayload {
  title: string;
  columns: { label: string; format: ValueFormat }[];
  deltaLabel: string;
  seriesLabel: string;
  quarters: string[];
  rows: TableRow[];
  citations: { n: number; evidenceId: string; label: string }[];
}

export interface HitlRequest {
  id: string;
  title: string;
  question: string;
  options: string[];
}

export type Phase =
  | "decomposing"
  | "awaiting_input"
  | "memory"
  | "executing"
  | "streaming"
  | "verifying"
  | "done"
  | "stopped";

export type SimEvent =
  | { type: "phase"; phase: Phase }
  | { type: "decompose"; fragments: Fragment[] }
  | { type: "cache"; fragmentId: string; status: CacheStatus }
  | { type: "dag_init"; nodes: DagNode[] }
  | { type: "dag_node"; nodeId: string; state: StepState }
  | { type: "trace"; event: TraceEvent }
  | { type: "evidence"; evidence: Evidence }
  | { type: "entities"; entities: Company[]; periods: string[] }
  | { type: "response"; response: ResponsePayload }
  | { type: "token"; text: string }
  | { type: "citation_verified" }
  | { type: "final"; totalMs: number };

export interface ApprovalEntry {
  rowId: string;
  label: string;
  at: string;
}

export interface UserMessage {
  id: string;
  role: "user";
  text: string;
  forceRefresh: boolean;
}

export interface LiveCitation {
  id?: number;
  fragmentId?: string;
  source?: string;
  adsh?: string;
  tag?: string;
  snippet?: string;
  label: string;
  url?: string;
}

export interface AssistantMessage {
  id: string;
  role: "assistant";
  phase: Phase;
  fragments: Fragment[];
  cache: Record<string, CacheStatus>;
  dagNodes: DagNode[];
  dag: Record<string, StepState>;
  trace: TraceEvent[];
  evidence: Evidence[];
  text: string;
  citationsVerified: boolean;
  response: ResponsePayload | null;
  approvalLog: ApprovalEntry[];
  totalMs: number;
  liveCitations?: LiveCitation[];
  followUps?: string[];
  chartPayload?: Record<string, unknown> | null;
  usage?: {
    input_tokens: number;
    output_tokens: number;
    thinking_tokens?: number;
    total_tokens: number;
    estimated_cost_usd: number;
    by_model?: Record<
      string,
      {
        input_tokens: number;
        output_tokens: number;
        thinking_tokens?: number;
        total_tokens: number;
        calls: number;
        estimated_cost_usd: number;
      }
    >;
  } | null;
}

export type Message = UserMessage | AssistantMessage;

export interface Thread {
  id: string;
  title: string;
  group: string;
  tickers: string[];
  messages: Message[];
  entities: Company[];
  periods: string[];
}
