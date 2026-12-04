import { Moon, PanelRight, Sun } from "lucide-react";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { useActiveThread, useStore } from "@/lib/store";

import { AssistantTurn } from "./AssistantTurn";
import { Pill } from "./bits";
import { Composer } from "./Composer";
import { useRunner } from "./use-runner";

const SUGGESTIONS = [
  "Compare long-term debt for regional banks KEY, CFG and ZION in 2025Q3",
  "What is the cash runway for SNOW, DDOG and PATH as of 2025Q2?",
  "Any 8-K incidents for CRWD after its latest filing?",
  "Compare gross margin for AAPL, MSFT and NVDA",
];

export function CenterCanvas() {
  const thread = useActiveThread();
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  const drawer = useStore((s) => s.drawer);
  const setDrawer = useStore((s) => s.setDrawer);
  const { send, stop, running } = useRunner();
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastLen = thread?.messages.length ?? 0;
  const lastText = (() => { const l = thread?.messages.at(-1); return l?.role === "assistant" ? l.text.length + l.trace.length : 0; })();

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [lastLen, lastText, thread?.id]);

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-canvas">
      <div className="flex h-12 shrink-0 items-center gap-2 px-4">
        <h1 className="min-w-0 truncate text-sm font-semibold">{thread?.title ?? "No research selected"}</h1>
        <div className="flex gap-1">{thread?.tickers.map((t) => <Pill key={t}>{t}</Pill>)}</div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Pill tone="amber">Demo · simulated agent</Pill>
          <Button variant="ghost" size="icon" aria-label="Toggle theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>
          <Button variant={drawer.open ? "secondary" : "ghost"} size="icon" aria-label="Toggle evidence inspector" onClick={() => setDrawer({ open: !drawer.open })}>
            <PanelRight className="size-4" />
          </Button>
        </div>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[920px] space-y-6 px-6 py-6">
          {thread && thread.messages.length === 0 && (
            <div className="pt-16">
              <h2 className="text-2xl font-semibold tracking-tight">What are we researching?</h2>
              <p className="mt-1 text-sm text-muted-foreground">Every number comes with the SQL rows, footnotes and math behind it.</p>
              <div className="mt-6 grid grid-cols-2 gap-2">
                {SUGGESTIONS.map((s) => (
                  <Button variant="plain" size="plain" key={s} onClick={() => send(s, false)} className="whitespace-normal rounded-md border border-border bg-card p-3 text-left text-[13px] hover:border-ring">{s}</Button>
                ))}
              </div>
            </div>
          )}
          {thread?.messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="flex justify-end">
                <div className="max-w-[80%] rounded-lg bg-secondary px-3.5 py-2 text-[14px]">
                  {m.text.split(/(@[A-Z]{1,5}\b)/g).map((p, i) => (p.startsWith("@") ? <span key={i} className="font-mono text-brand">{p}</span> : p))}
                  {m.forceRefresh && <div className="mt-1"><Pill tone="amber">Force refresh</Pill></div>}
                </div>
              </div>
            ) : (
              <AssistantTurn key={m.id} m={m} threadId={thread.id} />
            ),
          )}
        </div>
      </div>

      <div className="shrink-0 px-6 pb-4">
        <div className="mx-auto max-w-[920px]">
          <Composer onSend={send} onStop={stop} running={!!running} />
        </div>
      </div>
    </main>
  );
}
