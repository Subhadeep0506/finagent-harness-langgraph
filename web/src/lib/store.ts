import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { analyzePrompt, applyEvent, buildScenario, materialize, resolveCache } from "./sim/engine";
import type {
  AssistantMessage,
  Company,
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

interface PendingHitl {
  request: HitlRequest;
  resolve: (answer: string) => void;
}

interface State {
  threads: Thread[];
  activeThreadId: string;
  cacheKeys: string[];
  memory: NoteItem[];
  context: ContextFile[];
  settings: Settings;
  theme: "light" | "dark";
  leftCollapsed: boolean;
  drawer: { open: boolean; tab: DrawerTab; evidenceId: string | null; traceId: string | null; messageId: string | null };
  pendingHitl: PendingHitl | null;

  setActiveThread: (id: string) => void;
  newThread: () => void;
  deleteThread: (id: string) => void;
  addMessage: (threadId: string, m: Message) => void;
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
  openEvidence: (opts: { evidenceId?: string | null; traceId?: string | null; messageId?: string | null; tab?: DrawerTab }) => void;
  setDrawer: (d: Partial<State["drawer"]>) => void;
  setPendingHitl: (p: PendingHitl | null) => void;
}

/* ---------- seeded demo threads (deterministic) ---------- */
function seedThread(id: string, title: string, group: string, prompts: string[], memory: string[]) {
  const messages: Message[] = [];
  let entities: Company[] = [];
  let periods: string[] = [];
  const keys: string[] = [];
  prompts.forEach((p, i) => {
    const plan = analyzePrompt(p, { entities, periods });
    const spec = buildScenario({ ...plan, period: plan.period ?? "2025Q3" }, { memory });
    messages.push({ id: `${id}-u${i}`, role: "user", text: p, forceRefresh: false });
    messages.push(materialize(`${id}-a${i}`, spec, resolveCache(spec.fragments, [], false)));
    entities = spec.entities;
    periods = Array.from(new Set([...periods, ...spec.periods]));
    keys.push(...spec.fragments.map((f) => f.cacheKey));
  });
  const thread: Thread = { id, title, group, tickers: entities.map((e) => e.ticker), messages, entities, periods };
  return { thread, keys };
}

const SEED_MEMORY: NoteItem[] = [
  { id: "m1", text: "Net Debt = Long-Term Debt + Short-Term Debt − Cash" },
  { id: "m2", text: "Cash runway uses trailing-quarter operating cash burn" },
];
const SEED_CONTEXT_FILES: ContextFile[] = [
  { id: "cf1", name: "US-Regional-Banks-Coverage-2025.pdf", size: 428_032, type: "application/pdf", updatedAt: "2026-11-28T14:20:00.000Z" },
  { id: "cf2", name: "SaaS-Benchmark-Multiples-Q3.csv", size: 84_992, type: "text/csv", updatedAt: "2026-11-29T09:15:00.000Z" },
];

function seeds() {
  const mem = SEED_MEMORY.map((m) => m.text);
  const a = seedThread("t1", "Regional banks debt exposure", "Today", [
    "Compare long-term debt for regional banks KEY, CFG and ZION in 2025Q3",
    "Now check their cash runway",
  ], mem);
  const b = seedThread("t2", "SaaS cash runway", "Yesterday", [
    "What is the cash runway for SNOW, DDOG and PATH as of 2025Q2?",
  ], mem);
  const c = seedThread("t3", "AAPL vs MSFT margins", "Previous 7 days", [
    "Compare revenue and gross margin for AAPL and MSFT in FY2024",
  ], mem);
  return { threads: [a.thread, b.thread, c.thread], keys: [...a.keys, ...b.keys, ...c.keys] };
}
const SEEDS = seeds();

function mapThread(threads: Thread[], id: string, fn: (t: Thread) => Thread) {
  return threads.map((t) => (t.id === id ? fn(t) : t));
}
function mapAssistant(t: Thread, mid: string, fn: (m: AssistantMessage) => AssistantMessage): Thread {
  return { ...t, messages: t.messages.map((m) => (m.id === mid && m.role === "assistant" ? fn(m) : m)) };
}
const uid = () => Math.random().toString(36).slice(2, 10);

export const useStore = create<State>()(
  persist(
    (set) => ({
      threads: SEEDS.threads,
      activeThreadId: "t1",
      cacheKeys: SEEDS.keys,
      memory: SEED_MEMORY,
      context: SEED_CONTEXT_FILES,
      settings: { name: "Priya Raman", email: "priya@research.demo", defaultFiling: "10-Q", speed: 1 },
      theme: "dark",
      leftCollapsed: false,
      drawer: { open: false, tab: "sql", evidenceId: null, traceId: null, messageId: null },
      pendingHitl: null,

      setActiveThread: (id) =>
        set({ activeThreadId: id, drawer: { open: false, tab: "sql", evidenceId: null, traceId: null, messageId: null } }),
      newThread: () =>
        set((s) => {
          const id = `t-${uid()}`;
          const t: Thread = { id, title: "New research", group: "Today", tickers: [], messages: [], entities: [], periods: [] };
          return { threads: [t, ...s.threads], activeThreadId: id, drawer: { ...s.drawer, open: false, evidenceId: null, traceId: null } };
        }),
      deleteThread: (id) =>
        set((s) => {
          const threads = s.threads.filter((t) => t.id !== id);
          return { threads, activeThreadId: s.activeThreadId === id ? (threads[0]?.id ?? "") : s.activeThreadId };
        }),
      addMessage: (threadId, m) =>
        set((s) => ({
          threads: mapThread(s.threads, threadId, (t) => ({
            ...t,
            title: t.messages.length === 0 && m.role === "user" ? m.text.slice(0, 48) : t.title,
            messages: [...t.messages, m],
          })),
        })),
      applyStream: (threadId, messageId, ev) =>
        set((s) => ({
          threads: mapThread(s.threads, threadId, (t) => {
            let next = mapAssistant(t, messageId, (m) => applyEvent(m, ev));
            if (ev.type === "entities") {
              next = {
                ...next,
                entities: ev.entities,
                tickers: Array.from(new Set([...next.tickers, ...ev.entities.map((e) => e.ticker)])),
                periods: Array.from(new Set([...next.periods, ...ev.periods])),
              };
            }
            return next;
          }),
        })),
      stopMessage: (threadId, messageId) =>
        set((s) => ({
          threads: mapThread(s.threads, threadId, (t) =>
            mapAssistant(t, messageId, (m) => (m.phase === "done" ? m : { ...m, phase: "stopped" })),
          ),
        })),
      addCacheKeys: (keys) => set((s) => ({ cacheKeys: Array.from(new Set([...s.cacheKeys, ...keys])) })),
      removeEntity: (ticker) =>
        set((s) => ({
          threads: mapThread(s.threads, s.activeThreadId, (t) => ({ ...t, entities: t.entities.filter((e) => e.ticker !== ticker) })),
        })),
      removePeriod: (p) =>
        set((s) => ({
          threads: mapThread(s.threads, s.activeThreadId, (t) => ({ ...t, periods: t.periods.filter((x) => x !== p) })),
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
      setMemory: (items) => set({ memory: items }),
      addContextFiles: (files) =>
        set((s) => {
          const now = new Date().toISOString();
          const next = files.map((f) => ({ ...f, id: `cf-${uid()}`, updatedAt: now }));
          return { context: [...s.context, ...next] };
        }),
      replaceContextFile: (id, file) =>
        set((s) => {
          const now = new Date().toISOString();
          return {
            context: s.context.map((c) => (c.id === id ? { ...file, id: c.id, updatedAt: now } : c)),
          };
        }),
      removeContextFile: (id) => set((s) => ({ context: s.context.filter((c) => c.id !== id) })),
      updateSettings: (p) => set((s) => ({ settings: { ...s.settings, ...p } })),
      setTheme: (theme) => set({ theme }),
      toggleLeft: () => set((s) => ({ leftCollapsed: !s.leftCollapsed })),
      openEvidence: ({ evidenceId = null, traceId = null, messageId = null, tab }) =>
        set((s) => {
          const thread = s.threads.find((t) => t.id === s.activeThreadId);
          const ev = thread?.messages.flatMap((m) => (m.role === "assistant" ? m.evidence : [])).find((e) => e.id === evidenceId);
          const t: DrawerTab = tab ?? (ev ? (ev.kind === "sql" ? "sql" : ev.kind === "python" ? "python" : "text") : s.drawer.tab);
          return { drawer: { open: true, tab: t, evidenceId, traceId, messageId } };
        }),
      setDrawer: (d) => set((s) => ({ drawer: { ...s.drawer, ...d } })),
      setPendingHitl: (p) => set({ pendingHitl: p }),
    }),
    {
      name: "provenance-workspace-v1",
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
      partialize: (s) => ({
        threads: s.threads,
        activeThreadId: s.activeThreadId,
        cacheKeys: s.cacheKeys,
        memory: s.memory,
        context: s.context,
        settings: s.settings,
        theme: s.theme,
        leftCollapsed: s.leftCollapsed,
      }),
      onRehydrateStorage: () => (state) => {
        // Streams can't survive a reload: mark unfinished answers as stopped.
        if (!state) return;
        const hasLegacyContext =
          !Array.isArray(state.context) ||
          state.context.some((c) => typeof c !== "object" || c === null || !("name" in c));
        useStore.setState({
          ...(hasLegacyContext ? { context: SEED_CONTEXT_FILES } : {}),
          threads: state.threads.map((t) => ({
            ...t,
            messages: t.messages.map((m) =>
              m.role === "assistant" && m.phase !== "done" ? { ...m, phase: "stopped" as const } : m,
            ),
          })),
        });
      },
    },
  ),
);

export function useActiveThread(): Thread | undefined {
  return useStore((s) => s.threads.find((t) => t.id === s.activeThreadId));
}
