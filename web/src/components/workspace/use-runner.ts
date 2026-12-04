import { useCallback, useEffect, useRef, useState } from "react";

import { COMPANY_GROUPS, PERIOD_OPTIONS, companyByTicker } from "@/lib/sim/data";
import { analyzePrompt, buildScenario, detectPeriod, emptyAssistant, resolveCache, scriptEvents } from "@/lib/sim/engine";
import type { Company, HitlRequest, SimEvent } from "@/lib/sim/types";
import { useStore } from "@/lib/store";

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Error("aborted"));
    const onAbort = () => { clearTimeout(t); reject(new Error("aborted")); };
    const t = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

const uid = () => Math.random().toString(36).slice(2, 10);

/** Replays a simulated agent run; swap for an EventSource consumer when the backend exists. */
export function useRunner() {
  const ctrlRef = useRef<AbortController | null>(null);
  const [running, setRunning] = useState<{ threadId: string; messageId: string } | null>(null);

  useEffect(() => () => ctrlRef.current?.abort(), []);

  const ask = useCallback((request: HitlRequest, signal: AbortSignal) => {
    return new Promise<string>((resolve, reject) => {
      useStore.getState().setPendingHitl({ request, resolve: (a) => { useStore.getState().setPendingHitl(null); resolve(a); } });
      signal.addEventListener("abort", () => { useStore.getState().setPendingHitl(null); reject(new Error("aborted")); }, { once: true });
    });
  }, []);

  const send = useCallback(async (prompt: string, forceRefresh: boolean) => {
    const s = useStore.getState();
    const thread = s.threads.find((t) => t.id === s.activeThreadId);
    if (!thread || ctrlRef.current) return;
    const tid = thread.id;
    const mid = `a-${uid()}`;
    s.addMessage(tid, { id: `u-${uid()}`, role: "user", text: prompt, forceRefresh });
    s.addMessage(tid, emptyAssistant(mid));
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    setRunning({ threadId: tid, messageId: mid });
    const emit = (ev: SimEvent) => useStore.getState().applyStream(tid, mid, ev);

    try {
      const plan = analyzePrompt(prompt, { entities: thread.entities, periods: thread.periods });
      if (!/\b(10-K|10-Q|8-K)\b/i.test(prompt) && plan.kind !== "incident") plan.filing = s.settings.defaultFiling;
      emit({ type: "trace", event: { id: "t-decompose", kind: "decompose", label: "Decomposing query", detail: "", latencyMs: 0, status: "running" } });
      await sleep(450, ctrl.signal);

      if (!plan.entities.length) {
        emit({ type: "phase", phase: "awaiting_input" });
        emit({ type: "trace", event: { id: "t-hitl-ent", kind: "hitl", label: "Gap: no companies identified", detail: "Waiting for analyst input.", latencyMs: 0, status: "warn" } });
        const answer = await ask({ id: uid(), title: "Which companies?", question: "I couldn't tell which companies you mean, and nothing is pinned in this session. Pick a group or type tickers.", options: COMPANY_GROUPS.map((g) => g.label) }, ctrl.signal);
        const group = COMPANY_GROUPS.find((g) => g.label === answer);
        const picked: Company[] = (group ? group.tickers : answer.toUpperCase().match(/[A-Z]{1,5}/g) ?? [])
          .map((t) => companyByTicker(t)).filter((c): c is Company => !!c);
        if (!picked.length) throw new Error("No supported company selected");
        plan.entities = picked;
        emit({ type: "trace", event: { id: "t-hitl-ent", kind: "hitl", label: `Analyst selected ${plan.entities.map((e) => e.ticker).join(", ")}`, detail: `Answer: “${answer}”`, latencyMs: 0, status: "ok" } });
      }
      if (!plan.period) {
        emit({ type: "phase", phase: "awaiting_input" });
        emit({ type: "trace", event: { id: "t-hitl-per", kind: "hitl", label: "Gap: fiscal period not specified", detail: "Waiting for analyst input.", latencyMs: 0, status: "warn" } });
        const answer = await ask({ id: uid(), title: "Which fiscal period?", question: `Which period should I use for ${plan.entities.map((e) => e.ticker).join(", ")}?`, options: PERIOD_OPTIONS }, ctrl.signal);
        plan.period = detectPeriod(answer) ?? "2025Q3";
        emit({ type: "trace", event: { id: "t-hitl-per", kind: "hitl", label: `Analyst selected ${plan.period}`, detail: `Answer: “${answer}”`, latencyMs: 0, status: "ok" } });
      }

      const st = useStore.getState();
      const spec = buildScenario(
        { ...plan, period: plan.period },
        { memory: [...st.memory.map((m) => m.text), ...st.context.map((f) => `Context file: ${f.name}`)] },
      );
      const cache = resolveCache(spec.fragments, st.cacheKeys, forceRefresh);
      for (const step of scriptEvents(spec, cache)) {
        if (step.delay) await sleep(step.delay / useStore.getState().settings.speed, ctrl.signal);
        emit(step.ev);
      }
      useStore.getState().addCacheKeys(spec.fragments.map((f) => f.cacheKey));
    } catch (error) {
      if (!ctrl.signal.aborted) emit({ type: "trace", event: { id: "t-error", kind: "hitl", label: "Run interrupted — try supported tickers", detail: error instanceof Error ? error.message : "Simulation interrupted", latencyMs: 0, status: "error" } });
      useStore.getState().stopMessage(tid, mid);
    } finally {
      ctrlRef.current = null;
      setRunning(null);
    }
  }, [ask]);

  const stop = useCallback(() => ctrlRef.current?.abort(), []);
  return { send, stop, running };
}
