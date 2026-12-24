import { Bot, Moon, PanelRight, Sun, User } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useActiveThread, useStore } from "@/lib/store";

import { AssistantTurn } from "./AssistantTurn";
import { Pill } from "./bits";
import { Composer } from "./Composer";
import { HitlModal } from "./HitlModal";
import { SampleQuestionsCarousel } from "./SampleQuestionsCarousel";
import { useRunner } from "./use-runner";

const SUGGESTIONS = [
  "What were total revenues and net income for Apple Inc. in its latest 10-K?",
  "What were total assets and long-term debt for Microsoft Corp. in FY2024?",
  "List the cash and cash equivalents reported by Nvidia Corp. in its latest 10-K.",
  "Compare total revenues for Alphabet Inc. and Amazon.com Inc. in FY2024.",
];

export function CenterCanvas() {
  const thread = useActiveThread();
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  const drawer = useStore((s) => s.drawer);
  const setDrawer = useStore((s) => s.setDrawer);
  const pendingHitl = useStore((s) => s.pendingHitl);
  const backendError = useStore((s) => s.backendError);
  const { send, stop, running } = useRunner();
  const [draft, setDraft] = useState<{ text: string; nonce: number } | null>(null);
  const fillDraft = (q: string) => setDraft({ text: q, nonce: Date.now() });
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastLen = thread?.messages.length ?? 0;
  const lastText = (() => {
    const l = thread?.messages.at(-1);
    return l?.role === "assistant" ? l.text.length + l.trace.length : 0;
  })();

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [lastLen, lastText, thread?.id]);

  return (
    <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-canvas">
      <div className="absolute inset-x-0 top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b border-border/40 bg-canvas/70 px-4 backdrop-blur-xl">
        <h1 className="min-w-0 truncate text-sm font-semibold">
          {thread?.title ?? "New research"}
        </h1>
        <div className="flex gap-1">
          {thread?.tickers.map((t) => (
            <Pill key={t}>{t}</Pill>
          ))}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {backendError && <Pill tone="neg">API offline</Pill>}
          <Button
            variant="ghost"
            size="icon"
            aria-label="Toggle theme"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>
          <Button
            variant={drawer.open ? "secondary" : "ghost"}
            size="icon"
            aria-label="Toggle evidence inspector"
            onClick={() => setDrawer({ open: !drawer.open })}
          >
            <PanelRight className="size-4" />
          </Button>
        </div>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[820px] space-y-6 px-6 pt-18 pb-56">
          {(!thread || thread.messages.length === 0) && (
            <div className="pt-16">
              <h2 className="text-2xl font-semibold tracking-tight">What are we researching?</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Type <span className="font-mono text-brand">@</span> to search companies. Every
                number comes with its SQL rows, footnotes, and math.
              </p>
              {backendError && (
                <p className="mt-3 rounded-xl border border-negative/40 bg-negative/10 px-3 py-2 font-mono text-[12px] text-negative">
                  Could not reach backend: {backendError}
                </p>
              )}
              <div className="mt-6 grid grid-cols-2 gap-2">
                {SUGGESTIONS.map((s) => (
                  <Button
                    variant="plain"
                    size="plain"
                    key={s}
                    onClick={() => fillDraft(s)}
                    className="whitespace-normal rounded-2xl border border-border bg-card p-3.5 text-left text-[13px] hover:border-ring"
                  >
                    {s}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {thread?.messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="flex items-start justify-end gap-2.5">
                <div className="max-w-[78%] rounded-2xl rounded-tr-sm border border-border/60 bg-secondary px-4 py-2.5 text-[14px]">
                  {m.text.split(/(@[^\s]+)/g).map((p, i) =>
                    p.startsWith("@") ? (
                      <span key={i} className="font-mono text-brand">
                        {p}
                      </span>
                    ) : (
                      p
                    ),
                  )}
                  {m.forceRefresh && (
                    <div className="mt-1">
                      <Pill tone="amber">Force refresh</Pill>
                    </div>
                  )}
                </div>
                <span
                  aria-label="You"
                  className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border border-border bg-surface text-muted-foreground"
                >
                  <User className="size-3.5" />
                </span>
              </div>
            ) : (
              <div key={m.id} className="flex items-start gap-2.5">
                <span
                  aria-label="Assistant"
                  className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border border-brand/40 bg-brand/15 text-brand"
                >
                  <Bot className="size-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <AssistantTurn m={m} threadId={thread.id} onFollowUp={fillDraft} />
                </div>
              </div>
            ),
          )}
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-canvas via-canvas/75 to-transparent px-4 pt-6 pb-4">
        <div className="pointer-events-auto mx-auto w-full max-w-[980px] space-y-2">
          {pendingHitl ? (
            <HitlModal />
          ) : (
            <>
              {!running && <SampleQuestionsCarousel onSelect={fillDraft} />}
              <Composer
                onSend={(text, force, tags) => void send(text, force, tags)}
                onStop={stop}
                running={!!running}
                draft={draft}
              />
            </>
          )}
        </div>
      </div>
    </main>
  );
}
