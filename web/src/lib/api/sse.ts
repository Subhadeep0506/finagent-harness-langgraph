import { API_V1 } from "./client";
import type { ContextTag, StreamFrame } from "./types";

export interface StreamChatPayload {
  thread_id: string;
  query: string;
  display_query?: string;
  tags?: ContextTag[];
  user_id?: string;
  active_context?: Record<string, unknown>;
  force_refresh?: boolean;
}

export interface ResumeChatPayload {
  thread_id: string;
  response: unknown;
}

export function parseSseBlock(block: string): StreamFrame | null {
  const lines = block.split(/\r?\n/);
  let eventName = "";
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (!eventName || dataLines.length === 0) return null;
  try {
    const data = JSON.parse(dataLines.join("\n"));
    return { event: eventName, data } as StreamFrame;
  } catch {
    return null;
  }
}

async function consumeSse(
  path: string,
  body: unknown,
  onFrame: (frame: StreamFrame) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch(`${API_V1}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => res.statusText);
    throw new Error(`Stream error ${res.status}: ${detail || res.statusText}`);
  }
  if (!res.body) throw new Error("Empty SSE response body.");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIndex = buffer.search(/\r?\n\r?\n/);
      while (sepIndex !== -1) {
        const match = buffer.match(/\r?\n\r?\n/);
        const sepLen = match ? match[0].length : 2;
        const block = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + sepLen);
        const frame = parseSseBlock(block);
        if (frame) onFrame(frame);
        sepIndex = buffer.search(/\r?\n\r?\n/);
      }
    }

    const tail = buffer.trim();
    if (tail) {
      const frame = parseSseBlock(tail);
      if (frame) onFrame(frame);
    }
  } finally {
    reader.releaseLock();
  }
}

export function streamChat(
  payload: StreamChatPayload,
  onFrame: (frame: StreamFrame) => void,
  signal: AbortSignal,
): Promise<void> {
  return consumeSse("/chat/stream", payload, onFrame, signal);
}

export function resumeChat(
  payload: ResumeChatPayload,
  onFrame: (frame: StreamFrame) => void,
  signal: AbortSignal,
): Promise<void> {
  return consumeSse("/chat/resume", payload, onFrame, signal);
}
