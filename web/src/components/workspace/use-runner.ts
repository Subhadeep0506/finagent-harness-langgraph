import { useCallback, useEffect, useRef, useState } from "react";

import { completeToPatch, progressToTrace } from "@/lib/api/adapter";
import { resumeChat, streamChat } from "@/lib/api/sse";
import type { BackendInterrupt, ContextTag, StreamFrame } from "@/lib/api/types";
import { emptyAssistant } from "@/lib/sim/engine";
import { useStore } from "@/lib/store";

const uid = () => Math.random().toString(36).slice(2, 10);

export function useRunner() {
  const ctrlRef = useRef<AbortController | null>(null);
  const [running, setRunning] = useState<{ threadId: string; messageId: string } | null>(null);

  useEffect(() => () => ctrlRef.current?.abort(), []);

  const askInterrupt = useCallback((interrupt: BackendInterrupt, signal: AbortSignal) => {
    return new Promise<unknown>((resolve, reject) => {
      const onAbort = () => {
        useStore.getState().setPendingHitl(null);
        reject(new Error("aborted"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      useStore.getState().setPendingHitl({
        interrupt,
        resolve: (answer) => {
          signal.removeEventListener("abort", onAbort);
          useStore.getState().setPendingHitl(null);
          resolve(answer);
        },
      });
    });
  }, []);

  const send = useCallback(
    async (displayText: string, forceRefresh: boolean, tags: ContextTag[] = []) => {
      const s = useStore.getState();
      if (ctrlRef.current) return;

      let tid = s.activeThreadId;
      if (!tid) {
        const created = await s.newThread();
        if (!created) return;
        tid = created;
      }

      const mid = `a-${uid()}`;
      s.addMessage(tid, { id: `u-${uid()}`, role: "user", text: displayText, forceRefresh });
      s.addMessage(tid, emptyAssistant(mid));
      s.setDrawer({ messageId: mid, evidenceId: null, traceId: null, tab: "sql" });

      const ctrl = new AbortController();
      ctrlRef.current = ctrl;
      setRunning({ threadId: tid, messageId: mid });
      const startedAt = Date.now();
      let seq = 0;

      const handleFrame = async (frame: StreamFrame): Promise<BackendInterrupt | null> => {
        const store = useStore.getState();
        if (frame.event === "progress") {
          const mapped = progressToTrace(frame.data, ++seq);
          if (mapped.phase) {
            store.applyStream(tid, mid, { type: "phase", phase: mapped.phase });
          }
          store.applyStream(tid, mid, { type: "trace", event: mapped.event });
          return null;
        }
        if (frame.event === "interrupt") {
          store.applyStream(tid, mid, { type: "phase", phase: "awaiting_input" });
          return frame.data.interrupt;
        }
        if (frame.event === "complete") {
          const patch = completeToPatch(frame.data);
          const now = Date.now();
          const currentThread = store.threads.find((t) => t.id === tid);
          const currentMsg = currentThread?.messages.find((m) => m.id === mid);
          const settledTrace =
            currentMsg && currentMsg.role === "assistant"
              ? currentMsg.trace.map((t) =>
                  t.status === "running" || t.status === "warn"
                    ? {
                        ...t,
                        status: (frame.data.status === "aborted" ? "error" : "ok") as
                          "ok" | "error",
                        rawStatus: frame.data.status === "aborted" ? "failed" : "done",
                        latencyMs:
                          t.latencyMs > 0
                            ? t.latencyMs
                            : t.startedAt
                              ? Math.max(0, now - t.startedAt)
                              : 0,
                      }
                    : t,
                )
              : undefined;
          store.patchAssistant(tid, mid, {
            ...patch,
            ...(settledTrace ? { trace: settledTrace } : {}),
            totalMs: now - startedAt,
          });
          return null;
        }
        if (frame.event === "error") {
          const now = Date.now();
          const currentThread = store.threads.find((t) => t.id === tid);
          const currentMsg = currentThread?.messages.find((m) => m.id === mid);
          const settledTrace =
            currentMsg && currentMsg.role === "assistant"
              ? currentMsg.trace.map((t) =>
                  t.status === "running"
                    ? {
                        ...t,
                        status: "error" as const,
                        rawStatus: "failed",
                        latencyMs:
                          t.latencyMs > 0
                            ? t.latencyMs
                            : t.startedAt
                              ? Math.max(0, now - t.startedAt)
                              : 0,
                      }
                    : t,
                )
              : undefined;
          if (settledTrace) {
            store.patchAssistant(tid, mid, { trace: settledTrace });
          }
          store.applyStream(tid, mid, {
            type: "trace",
            event: {
              id: `err-${++seq}`,
              kind: "hitl",
              label: "Agent run failed",
              detail: frame.data.detail,
              latencyMs: 0,
              status: "error",
              rawStatus: "failed",
              meta: { error: frame.data.detail },
            },
          });
          store.stopMessage(tid, mid);
          return null;
        }
        return null;
      };

      try {
        let pendingInterrupt: BackendInterrupt | null = null;
        await streamChat(
          {
            thread_id: tid,
            query: displayText,
            display_query: displayText,
            tags,
            user_id: s.userId ?? undefined,
            force_refresh: forceRefresh,
          },
          (frame) => {
            if (frame.event === "interrupt") {
              pendingInterrupt = frame.data.interrupt;
            }
            void handleFrame(frame);
          },
          ctrl.signal,
        );

        while (pendingInterrupt && !ctrl.signal.aborted) {
          const interruptToAsk = pendingInterrupt;
          pendingInterrupt = null;
          const answer = await askInterrupt(interruptToAsk, ctrl.signal);
          await resumeChat(
            { thread_id: tid, response: answer },
            (frame) => {
              if (frame.event === "interrupt") {
                pendingInterrupt = frame.data.interrupt;
              }
              void handleFrame(frame);
            },
            ctrl.signal,
          );
        }
      } catch (error) {
        const now = Date.now();
        const st = useStore.getState();
        const currentThread = st.threads.find((t) => t.id === tid);
        const currentMsg = currentThread?.messages.find((m) => m.id === mid);
        if (currentMsg && currentMsg.role === "assistant") {
          st.patchAssistant(tid, mid, {
            trace: currentMsg.trace.map((t) =>
              t.status === "running"
                ? {
                    ...t,
                    status: "error" as const,
                    rawStatus: "failed",
                    latencyMs:
                      t.latencyMs > 0
                        ? t.latencyMs
                        : t.startedAt
                          ? Math.max(0, now - t.startedAt)
                          : 0,
                  }
                : t,
            ),
          });
        }
        if (!ctrl.signal.aborted) {
          useStore.getState().applyStream(tid, mid, {
            type: "trace",
            event: {
              id: `err-${++seq}`,
              kind: "hitl",
              label: "Connection interrupted",
              detail: error instanceof Error ? error.message : "Failed to reach backend API",
              latencyMs: 0,
              status: "error",
              rawStatus: "failed",
              meta: {
                error: error instanceof Error ? error.message : "Failed to reach backend API",
              },
            },
          });
        }
        useStore.getState().stopMessage(tid, mid);
      } finally {
        ctrlRef.current = null;
        setRunning(null);
      }
    },
    [askInterrupt],
  );

  const stop = useCallback(() => ctrlRef.current?.abort(), []);
  return { send, stop, running };
}
