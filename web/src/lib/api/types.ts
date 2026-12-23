export type ContextTagKind = "company" | "period" | "filing";

export interface ContextTag {
  kind: ContextTagKind;
  label: string;
  cik?: string | null;
  fy?: number | null;
  fp?: string | null;
  form?: string | null;
}

export interface EdgarCompany {
  cik: string;
  name: string;
  sic?: number | null;
  ticker?: string | null;
}

export interface EdgarFilters {
  years: number[];
  periods: string[];
  forms: string[];
}

export interface BackendUser {
  id: string;
  email: string;
  name: string;
  settings: Record<string, unknown>;
}

export interface BackendSession {
  id: string;
  user_id: string;
  title: string;
  pinned_entities: Array<{ cik?: string; name?: string; ticker?: string }>;
  session_meta: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface BackendMessage {
  id: string;
  session_id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string | null;
  citations: Array<Record<string, unknown>> | null;
  chart_payload: Record<string, unknown> | null;
  token_count: number | null;
  created_at: string;
}

export type InterruptStage = "before_planner" | "after_planner" | "before_executor";

export interface HitlOption {
  label: string;
  description?: string;
  recommended?: boolean;
}

export interface ClarificationQuestion {
  fragment_id: string;
  header?: string;
  question?: string;
  query: string;
  reason?: string;
  multi_select?: boolean;
  options?: HitlOption[];
}

export interface FragmentPlanItem {
  fragment_id?: string;
  fragment_query?: string;
  label?: string;
  use_cache?: boolean;
  has_cache_response?: boolean;
  cache_score?: number | null;
  reason?: string;
  proposed_mode?: "cache" | "fresh" | "skip";
}

export interface GatedTask {
  wave?: number;
  fragment_id?: string;
  action?: string;
  query?: string;
  tools?: string[];
  instructions?: string;
  rationale?: string;
  scrape?: boolean;
  depends_on?: string[];
}

export interface BackendInterrupt {
  stage: InterruptStage | string;
  reason?: string;
  questions?: ClarificationQuestion[];
  plan_summary?: string;
  fragment_plans?: FragmentPlanItem[];
  fragments?: Array<Record<string, unknown>>;
  strategy_summary?: string;
  execution_waves?: Array<Record<string, unknown>>;
  gated_tasks?: GatedTask[];
}

export interface TokenUsage {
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
}

export interface ChatStateResponse {
  thread_id: string;
  status: "completed" | "interrupted" | "aborted" | "not_found";
  interrupt?: BackendInterrupt | null;
  answer: string;
  citations: Array<Record<string, unknown>>;
  chart_payload?: Record<string, unknown> | null;
  follow_up_suggestions: string[];
  active_context: Record<string, unknown>;
  execution_results: Array<Record<string, unknown>>;
  history: Array<Record<string, unknown>>;
  usage?: TokenUsage | null;
  message_id?: string | null;
}

export type StreamFrame =
  | { event: "start"; data: { thread_id: string } }
  | { event: "progress"; data: Record<string, unknown> }
  | { event: "interrupt"; data: { thread_id: string; interrupt: BackendInterrupt } }
  | { event: "complete"; data: ChatStateResponse }
  | { event: "error"; data: { thread_id: string; detail: string } };
