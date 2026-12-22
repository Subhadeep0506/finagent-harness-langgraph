import type {
  BackendMessage,
  BackendSession,
  BackendUser,
  ChatStateResponse,
  EdgarCompany,
  EdgarFilters,
} from "./types";

export const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, "") ||
  "http://localhost:8000";

const API_V1 = `${API_BASE_URL}/api/v1`;

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_V1}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => res.statusText);
    throw new Error(`API ${res.status}: ${detail || res.statusText}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function getDefaultUser(): Promise<BackendUser> {
  return requestJson<BackendUser>("/users/default");
}

export function listSessions(userId: string): Promise<BackendSession[]> {
  return requestJson<BackendSession[]>(`/sessions/?user_id=${encodeURIComponent(userId)}`);
}

export function createSession(
  userId: string,
  title = "New research",
): Promise<BackendSession> {
  return requestJson<BackendSession>(`/sessions/?user_id=${encodeURIComponent(userId)}`, {
    method: "POST",
    body: JSON.stringify({ title, pinned_entities: [], session_meta: {} }),
  });
}

export function deleteSession(sessionId: string): Promise<void> {
  return requestJson<void>(`/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
}

export function unpinEntity(sessionId: string, cik: string): Promise<BackendSession> {
  return requestJson<BackendSession>(`/sessions/${encodeURIComponent(sessionId)}/unpin`, {
    method: "POST",
    body: JSON.stringify({ cik }),
  });
}

export function listMessages(sessionId: string): Promise<BackendMessage[]> {
  return requestJson<BackendMessage[]>(`/sessions/${encodeURIComponent(sessionId)}/messages/`);
}

export function searchCompanies(query: string, limit = 15): Promise<EdgarCompany[]> {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  return requestJson<EdgarCompany[]>(`/edgar/companies?${params.toString()}`);
}

export function getEdgarFilters(): Promise<EdgarFilters> {
  return requestJson<EdgarFilters>("/edgar/filters");
}

export function getThreadState(threadId: string): Promise<ChatStateResponse> {
  return requestJson<ChatStateResponse>(`/chat/threads/${encodeURIComponent(threadId)}`);
}

export function purgeCache(): Promise<{ deleted: number; scope_id: string }> {
  return requestJson<{ deleted: number; scope_id: string }>("/chat/cache", { method: "DELETE" });
}

export { API_V1 };
