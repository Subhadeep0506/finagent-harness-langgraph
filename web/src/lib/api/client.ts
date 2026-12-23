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

export function createSession(userId: string, title = "New research"): Promise<BackendSession> {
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

export interface MemoryNotePayload {
  id: string;
  text: string;
  updated_at?: string;
}

export interface ContextFilePayload {
  id: string;
  name: string;
  size: number;
  type: string;
  updated_at?: string;
}

export function listMemoryNotes(userId: string): Promise<MemoryNotePayload[]> {
  return requestJson<MemoryNotePayload[]>(`/memory/notes?user_id=${encodeURIComponent(userId)}`);
}

export function syncMemoryNotes(
  userId: string,
  notes: MemoryNotePayload[],
): Promise<MemoryNotePayload[]> {
  return requestJson<MemoryNotePayload[]>("/memory/notes/sync", {
    method: "PUT",
    body: JSON.stringify({ user_id: userId, notes }),
  });
}

export function listContextFiles(userId: string): Promise<ContextFilePayload[]> {
  return requestJson<ContextFilePayload[]>(
    `/memory/context-files?user_id=${encodeURIComponent(userId)}`,
  );
}

export function createContextFile(
  userId: string,
  file: ContextFilePayload,
): Promise<ContextFilePayload> {
  return requestJson<ContextFilePayload>("/memory/context-files", {
    method: "POST",
    body: JSON.stringify({ user_id: userId, ...file }),
  });
}

export function upsertContextFile(
  userId: string,
  file: ContextFilePayload,
): Promise<ContextFilePayload> {
  return requestJson<ContextFilePayload>(`/memory/context-files/${encodeURIComponent(file.id)}`, {
    method: "PUT",
    body: JSON.stringify({ user_id: userId, name: file.name, size: file.size, type: file.type }),
  });
}

export function deleteContextFile(userId: string, fileId: string): Promise<void> {
  return requestJson<void>(
    `/memory/context-files/${encodeURIComponent(fileId)}?user_id=${encodeURIComponent(userId)}`,
    { method: "DELETE" },
  );
}

export { API_V1 };
