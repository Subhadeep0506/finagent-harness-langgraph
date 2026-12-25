import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { backendMessageToUi } from "./api/adapter";
import {
  createContextFile as apiCreateContextFile,
  createSession,
  deleteContextFile as apiDeleteContextFile,
  deleteSession,
  getDefaultUser,
  listContextFiles as apiListContextFiles,
  listMemoryNotes as apiListMemoryNotes,
  listMessages,
  listSessions,
  syncMemoryNotes as apiSyncMemoryNotes,
  unpinEntity as apiUnpinEntity,
  upsertContextFile as apiUpsertContextFile,
} from "./api/client";
import type { BackendInterrupt, BackendSession } from "./api/types";
import { applyEvent } from "./sim/engine";
import type {
  AssistantMessage,
  FilingType,
  HitlRequest,
  Message,
  SimEvent,
  Thread,
} from "./sim/types";

export interface NoteItem {
  id: string;
  text: string;
}
export interface ContextFile {
  id: string;
  name: string;
  size: number;
  type: string;
  updatedAt: string;
}
export type DrawerTab = "sql" | "text" | "python";

export interface Settings {
  name: string;
  email: string;
  defaultFiling: FilingType;
  speed: number;
}

export interface PendingHitl {
  request?: HitlRequest;
  interrupt?: BackendInterrupt;
  resolve: (answer: unknown) => void;
}

interface State {
  userId: string | null;
  backendReady: boolean;
  backendError: string | null;
  threads: Thread[];
  activeThreadId: string;
  cacheKeys: string[];
  memory: NoteItem[];
  context: ContextFile[];
  settings: Settings;
  theme: "light" | "dark";
  leftCollapsed: boolean;
  drawer: {
    open: boolean;
    tab: DrawerTab;
    evidenceId: string | null;
    traceId: string | null;
    messageId: string | null;
  };
  pendingHitl: PendingHitl | null;

  bootstrapBackend: () => Promise<void>;
  loadThreadMessages: (threadId: string) => Promise<void>;
  setActiveThread: (id: string) => void;
  newThread: () => Promise<string | null>;
  deleteThread: (id: string) => Promise<void>;
  addMessage: (threadId: string, m: Message) => void;
  patchAssistant: (threadId: string, messageId: string, patch: Partial<AssistantMessage>) => void;
  applyStream: (threadId: string, messageId: string, ev: SimEvent) => void;
  stopMessage: (threadId: string, messageId: string) => void;
  addCacheKeys: (keys: string[]) => void;
  removeEntity: (ticker: string) => void;
  removePeriod: (p: string) => void;
  logApprovals: (threadId: string, messageId: string, rowIds: string[]) => void;
  setMemory: (items: NoteItem[]) => void;
  addContextFiles: (files: Omit<ContextFile, "id" | "updatedAt">[]) => void;
  replaceContextFile: (id: string, file: Omit<ContextFile, "id" | "updatedAt">) => void;
  removeContextFile: (id: string) => void;
  updateSettings: (s: Partial<Settings>) => void;
  setTheme: (t: "light" | "dark") => void;
  toggleLeft: () => void;
  openEvidence: (opts: {
    evidenceId?: string | null;
    traceId?: string | null;
    messageId?: string | null;
    tab?: DrawerTab;
  }) => void;
  setDrawer: (d: Partial<State["drawer"]>) => void;
  setPendingHitl: (p: PendingHitl | null) => void;
}

function sessionGroupLabel(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays <= 7) return "Previous 7 days";
  return "Earlier";
}

function backendSessionToThread(s: BackendSession): Thread {
  const entities = (s.pinned_entities ?? [])
    .filter((e) => e && (e.name || e.cik || e.ticker))
    .map((e) => ({
      ticker: e.ticker || (e.name ? e.name.slice(0, 6).toUpperCase() : String(e.cik ?? "")),
      name: e.name || e.ticker || String(e.cik ?? ""),
      cik: String(e.cik ?? ""),
      sector: "Technology" as const,
    }));
  return {
    id: s.id,
    title: s.title || "New research",
    group: sessionGroupLabel(s.updated_at || s.created_at),
    tickers: entities.map((e) => e.ticker).slice(0, 4),
    messages: [],
    entities,
    periods: [],
  };
}

function mapThread(threads: Thread[], id: string, fn: (t: Thread) => Thread) {
  return threads.map((t) => (t.id === id ? fn(t) : t));
}
function mapAssistant(
  t: Thread,
  mid: string,
  fn: (m: AssistantMessage) => AssistantMessage,
): Thread {
  return {
    ...t,
    messages: t.messages.map((m) => (m.id === mid && m.role === "assistant" ? fn(m) : m)),
  };
}

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      userId: null,
      backendReady: false,
      backendError: null,
      threads: [],
      activeThreadId: "",
      cacheKeys: [],
      memory: [],
      context: [],
      settings: {
        name: "Analyst",
        email: "analyst@provenance.local",
        defaultFiling: "10-Q",
        speed: 1,
      },
      theme: "dark",
      leftCollapsed: false,
      drawer: { open: false, tab: "sql", evidenceId: null, traceId: null, messageId: null },
      pendingHitl: null,

      bootstrapBackend: async () => {
        try {
          const user = await getDefaultUser();
          const sessions = await listSessions(user.id);
          let threads = sessions.map(backendSessionToThread);
          let activeId = threads[0]?.id ?? "";

          if (threads.length === 0) {
            const created = await createSession(user.id, "New research");
            threads = [backendSessionToThread(created)];
            activeId = created.id;
          }

          set({
            userId: user.id,
            backendReady: true,
            backendError: null,
            threads,
            activeThreadId: activeId,
            settings: { ...get().settings, name: user.name, email: user.email },
          });

          if (activeId) {
            await get().loadThreadMessages(activeId);
          }

          try {
            const [notes, files] = await Promise.all([
              apiListMemoryNotes(user.id),
              apiListContextFiles(user.id),
            ]);
            const patch: Partial<State> = {};
            if (notes.length > 0) {
              patch.memory = notes.map((n) => ({ id: n.id, text: n.text }));
            }
            if (files.length > 0) {
              patch.context = files.map((f) => ({
                id: f.id,
                name: f.name,
                size: f.size,
                type: f.type,
                updatedAt: f.updated_at || new Date().toISOString(),
              }));
            }
            if (Object.keys(patch).length > 0) set(patch);
          } catch {
            // Keep localStorage cache if memory endpoints are unavailable.
          }
        } catch (err) {
          set({
            backendReady: false,
            backendError: err instanceof Error ? err.message : "Could not connect to backend API.",
          });
        }
      },

      loadThreadMessages: async (threadId: string) => {
        try {
          const rows = await listMessages(threadId);
          const uiMessages = rows.map(backendMessageToUi);
          set((s) => ({
            threads: mapThread(s.threads, threadId, (t) => ({ ...t, messages: uiMessages })),
          }));
        } catch {
          // Keep existing thread messages if fetch fails transiently.
        }
      },

      setActiveThread: (id) => {
        set({
          activeThreadId: id,
          drawer: { open: false, tab: "sql", evidenceId: null, traceId: null, messageId: null },
        });
        if (id && get().backendReady) {
          void get().loadThreadMessages(id);
        }
      },

      newThread: async () => {
        const uid = get().userId;
        if (!uid) return null;
        try {
          const created = await createSession(uid, "New research");
          const thread = backendSessionToThread(created);
          set((s) => ({
            threads: [thread, ...s.threads],
            activeThreadId: thread.id,
            drawer: { ...s.drawer, open: false, evidenceId: null, traceId: null },
          }));
          return thread.id;
        } catch (err) {
          set({ backendError: err instanceof Error ? err.message : "Failed to create session." });
          return null;
        }
      },

      deleteThread: async (id) => {
        try {
          await deleteSession(id);
        } catch {
          // Continue removing locally so UI stays responsive.
        }
        set((s) => {
          const threads = s.threads.filter((t) => t.id !== id);
          const nextActive = s.activeThreadId === id ? (threads[0]?.id ?? "") : s.activeThreadId;
          return { threads, activeThreadId: nextActive };
        });
      },

      addMessage: (threadId, m) =>
        set((s) => ({
          threads: mapThread(s.threads, threadId, (t) => ({
            ...t,
            title:
              (t.messages.length === 0 || t.title === "New research") && m.role === "user"
                ? m.text.slice(0, 60)
                : t.title,
            messages: [...t.messages, m],
          })),
        })),

      patchAssistant: (threadId, messageId, patch) =>
        set((s) => ({
          threads: mapThread(s.threads, threadId, (t) =>
            mapAssistant(t, messageId, (m) => ({ ...m, ...patch })),
          ),
        })),

      applyStream: (threadId, messageId, ev) =>
        set((s) => ({
          threads: mapThread(s.threads, threadId, (t) => {
            let next = mapAssistant(t, messageId, (m) => applyEvent(m, ev));
            if (ev.type === "entities") {
              next = {
                ...next,
                entities: ev.entities,
                tickers: Array.from(
                  new Set([...next.tickers, ...ev.entities.map((e) => e.ticker)]),
                ),
                periods: Array.from(new Set([...next.periods, ...ev.periods])),
              };
            }
            return next;
          }),
        })),

      stopMessage: (threadId, messageId) =>
        set((s) => ({
          threads: mapThread(s.threads, threadId, (t) =>
            mapAssistant(t, messageId, (m) =>
              m.phase === "done" ? m : { ...m, phase: "stopped" },
            ),
          ),
        })),

      addCacheKeys: (keys) =>
        set((s) => ({ cacheKeys: Array.from(new Set([...s.cacheKeys, ...keys])) })),

      removeEntity: (ticker) => {
        const activeId = get().activeThreadId;
        const active = get().threads.find((t) => t.id === activeId);
        const match = active?.entities.find((e) => e.ticker === ticker);
        if (activeId && match?.cik && get().backendReady) {
          void apiUnpinEntity(activeId, match.cik).catch(() => {});
        }
        set((s) => ({
          threads: mapThread(s.threads, s.activeThreadId, (t) => ({
            ...t,
            entities: t.entities.filter((e) => e.ticker !== ticker),
          })),
        }));
      },

      removePeriod: (p) =>
        set((s) => ({
          threads: mapThread(s.threads, s.activeThreadId, (t) => ({
            ...t,
            periods: t.periods.filter((x) => x !== p),
          })),
        })),

      logApprovals: (threadId, messageId, rowIds) =>
        set((s) => ({
          threads: mapThread(s.threads, threadId, (t) =>
            mapAssistant(t, messageId, (m) => ({
              ...m,
              approvalLog: [
                ...m.approvalLog,
                ...rowIds.map((r) => ({
                  rowId: r,
                  label: m.response?.rows.find((x) => x.id === r)?.name ?? r,
                  at: new Date().toISOString(),
                })),
              ],
            })),
          ),
        })),

      setMemory: (items) => {
        set({ memory: items });
        const userId = get().userId;
        if (userId && get().backendReady) {
          void apiSyncMemoryNotes(userId, items).catch(() => {});
        }
      },
      addContextFiles: (files) => {
        const now = new Date().toISOString();
        const next = files.map((f) => ({
          ...f,
          id: `cf-${Math.random().toString(36).slice(2, 10)}`,
          updatedAt: now,
        }));
        set((s) => ({ context: [...s.context, ...next] }));
        const userId = get().userId;
        if (userId && get().backendReady) {
          for (const f of next) {
            void apiCreateContextFile(userId, f).catch(() => {});
          }
        }
      },
      replaceContextFile: (id, file) => {
        const now = new Date().toISOString();
        const updated = { ...file, id, updatedAt: now };
        set((s) => ({
          context: s.context.map((c) => (c.id === id ? updated : c)),
        }));
        const userId = get().userId;
        if (userId && get().backendReady) {
          void apiUpsertContextFile(userId, updated).catch(() => {});
        }
      },
      removeContextFile: (id) => {
        set((s) => ({ context: s.context.filter((c) => c.id !== id) }));
        const userId = get().userId;
        if (userId && get().backendReady) {
          void apiDeleteContextFile(userId, id).catch(() => {});
        }
      },
      updateSettings: (p) => set((s) => ({ settings: { ...s.settings, ...p } })),
      setTheme: (theme) => set({ theme }),
      toggleLeft: () => set((s) => ({ leftCollapsed: !s.leftCollapsed })),
      openEvidence: ({ evidenceId = null, traceId = null, messageId = null, tab }) =>
        set((s) => {
          const thread = s.threads.find((t) => t.id === s.activeThreadId);
          const targetMsg =
            (messageId
              ? thread?.messages.find((m) => m.id === messageId && m.role === "assistant")
              : undefined) ?? thread?.messages.findLast((m) => m.role === "assistant");
          const ev =
            targetMsg?.role === "assistant"
              ? targetMsg.evidence.find((e) => e.id === evidenceId)
              : undefined;
          const t: DrawerTab =
            tab ??
            (ev
              ? ev.kind === "sql"
                ? "sql"
                : ev.kind === "python"
                  ? "python"
                  : "text"
              : s.drawer.tab);
          return {
            drawer: {
              open: true,
              tab: t,
              evidenceId,
              traceId,
              messageId: targetMsg?.id ?? messageId,
            },
          };
        }),
      setDrawer: (d) => set((s) => ({ drawer: { ...s.drawer, ...d } })),
      setPendingHitl: (p) => set({ pendingHitl: p }),
    }),
    {
      name: "provenance-workspace-prefs-v1",
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
      partialize: (s) => ({
        settings: s.settings,
        theme: s.theme,
        leftCollapsed: s.leftCollapsed,
        memory: s.memory,
        context: s.context,
      }),
    },
  ),
);

export function useActiveThread(): Thread | undefined {
  return useStore((s) => s.threads.find((t) => t.id === s.activeThreadId));
}
