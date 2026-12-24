import {
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  FileText,
  Globe,
  ShieldAlert,
  Sigma,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { BackendInterrupt, GatedTask } from "@/lib/api/types";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

function useHitlHotkeys(onEnter?: () => void, onEscape?: () => void) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inField = tag === "INPUT" || tag === "TEXTAREA";
      if (e.key === "Escape" && onEscape) {
        e.preventDefault();
        onEscape();
      } else if (e.key === "Enter" && !e.shiftKey && !inField && onEnter) {
        e.preventDefault();
        onEnter();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onEnter, onEscape]);
}

function InlineHitlCard({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      role="region"
      aria-label="Agent approval prompt"
      className={cn(
        "overflow-hidden rounded-2xl border border-amber-500/40 bg-card/90 shadow-2xl backdrop-blur-xl animate-in fade-in-0 slide-in-from-bottom-2 duration-200",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function HitlModal() {
  const pending = useStore((s) => s.pendingHitl);
  const [text, setText] = useState("");

  useEffect(() => {
    setText("");
  }, [pending]);

  if (!pending) return null;

  if (pending.interrupt) {
    return <BackendInterruptModal interrupt={pending.interrupt} onResolve={pending.resolve} />;
  }

  const req = pending.request;
  if (!req) return null;
  const answer = (a: string) => {
    setText("");
    pending.resolve(a);
  };
  return (
    <InlineHitlCard className="p-4 space-y-3">
      <div className="space-y-1">
        <div className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-wider text-warn">
          <UserRound className="size-3.5" />
          Agent needs your input
        </div>
        <h3 className="text-[15px] font-semibold leading-snug">{req.title}</h3>
        <p className="text-[12.5px] text-muted-foreground">{req.question}</p>
      </div>
      <div className="grid gap-1.5">
        {req.options.map((o) => (
          <Button
            key={o}
            variant="outline"
            size="sm"
            className="justify-start rounded-xl font-mono text-xs"
            onClick={() => answer(o)}
          >
            {o}
          </Button>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) answer(text.trim());
        }}
      >
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Or type your answer…"
          aria-label="Your answer"
          className="h-8 rounded-xl text-xs"
        />
        <Button type="submit" size="sm" disabled={!text.trim()} className="rounded-xl">
          Reply
        </Button>
      </form>
    </InlineHitlCard>
  );
}

function ActionIcon({ action }: { action?: string }) {
  const a = (action ?? "").toLowerCase();
  if (a.includes("web")) return <Globe className="size-3.5 text-brand" />;
  if (a.includes("python") || a.includes("math")) return <Sigma className="size-3.5 text-brand" />;
  if (a.includes("rag")) return <FileText className="size-3.5 text-brand" />;
  return <Database className="size-3.5 text-brand" />;
}

function BackendInterruptModal({
  interrupt,
  onResolve,
}: {
  interrupt: BackendInterrupt;
  onResolve: (val: unknown) => void;
}) {
  if (interrupt.stage === "before_planner") {
    return <ClarificationForm interrupt={interrupt} onResolve={onResolve} />;
  }
  if (interrupt.stage === "after_planner") {
    return <PlanReviewForm interrupt={interrupt} onResolve={onResolve} />;
  }
  return <ExecutionApprovalForm interrupt={interrupt} onResolve={onResolve} />;
}

function ClarificationForm({
  interrupt,
  onResolve,
}: {
  interrupt: BackendInterrupt;
  onResolve: (val: unknown) => void;
}) {
  const questions = interrupt.questions ?? [];
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});

  useEffect(() => {
    const defaults: Record<string, string[]> = {};
    for (const q of questions) {
      const rec = (q.options ?? []).find((o) => o.recommended);
      if (rec) defaults[q.fragment_id] = [rec.label];
    }
    setSelected(defaults);
    setStep(0);
  }, [interrupt]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = questions[step];
  if (!current) return null;

  const fid = current.fragment_id;
  const picks = selected[fid] ?? [];
  const customText = custom[fid] ?? "";
  const isMulti = Boolean(current.multi_select);
  const hasAnswer = picks.length > 0 || customText.trim().length > 0;
  const isLast = step >= questions.length - 1;

  const toggleOption = (label: string) => {
    setSelected((prev) => {
      const curr = prev[fid] ?? [];
      if (isMulti) {
        return {
          ...prev,
          [fid]: curr.includes(label) ? curr.filter((x) => x !== label) : [...curr, label],
        };
      }
      return { ...prev, [fid]: [label] };
    });
  };

  const submitAll = () => {
    const answers: Record<string, string> = {};
    for (const q of questions) {
      const parts = [...(selected[q.fragment_id] ?? [])];
      const extra = (custom[q.fragment_id] ?? "").trim();
      if (extra) parts.push(extra);
      answers[q.fragment_id] = parts.join("; ");
    }
    onResolve({ answers });
  };

  useHitlHotkeys(
    canAdvance ? () => (isLast ? submit() : setStep((s) => s + 1)) : undefined,
    () => onResolve({ answers: {} }),
  );

  return (
    <InlineHitlCard>
      <div className="border-b border-border/70 bg-surface/60 px-4 py-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-wider text-warn">
            <UserRound className="size-3.5" />
            {current.header || "Clarification"}
          </div>
          <div className="flex items-center gap-2 font-mono text-[10.5px] text-muted-foreground">
            <span>
              Question {step + 1} of {questions.length}
            </span>
            <span className="hidden opacity-70 sm:inline">· Enter ↵ / Esc</span>
          </div>
        </div>
          {questions.length > 1 && (
            <div className="mt-2.5 flex gap-1">
              {questions.map((q, i) => (
                <div
                  key={q.fragment_id}
                  className={cn(
                    "h-1 flex-1 rounded-full transition-colors",
                    i <= step ? "bg-brand" : "bg-border",
                  )}
                />
              ))}
            </div>
          )}
        </div>

        <div className="max-h-[40vh] space-y-3 overflow-y-auto px-4 py-3">
          <div className="space-y-0.5 text-left">
            <h3 className="text-[15px] font-semibold leading-snug">
              {current.question || current.query}
            </h3>
            {current.reason && (
              <p className="text-[12px] text-muted-foreground">{current.reason}</p>
            )}
          </div>

          {(current.options ?? []).length > 0 && (
            <div className="space-y-2" role={isMulti ? "group" : "radiogroup"}>
              {(current.options ?? []).map((opt) => {
                const active = picks.includes(opt.label);
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => toggleOption(opt.label)}
                    className={cn(
                      "flex w-full items-start gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors",
                      active
                        ? "border-brand bg-brand/10"
                        : "border-border bg-card hover:border-ring/60 hover:bg-surface",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 grid size-4 shrink-0 place-items-center border",
                        isMulti ? "rounded-[4px]" : "rounded-full",
                        active
                          ? "border-brand bg-brand text-brand-foreground"
                          : "border-muted-foreground/40",
                      )}
                    >
                      {active && <Check className="size-2.5 stroke-[3]" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-foreground">
                        {opt.label}
                        {opt.recommended && (
                          <span className="rounded border border-hit/40 bg-hit/10 px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-hit">
                            Recommended
                          </span>
                        )}
                      </span>
                      {opt.description && (
                        <span className="mt-0.5 block text-[12px] text-muted-foreground">
                          {opt.description}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
              {(current.options ?? []).length > 0 ? "Or specify something else" : "Your answer"}
            </label>
            <Input
              value={customText}
              onChange={(e) => setCustom((prev) => ({ ...prev, [fid]: e.target.value }))}
              placeholder="Type a custom answer or extra context…"
              aria-label={`Custom answer for ${fid}`}
            />
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-border bg-surface/50 px-5 py-3">
          <Button
            variant="ghost"
            size="sm"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="gap-1"
          >
            <ChevronLeft className="size-4" />
            Back
          </Button>
          {isLast ? (
            <Button
              size="sm"
              disabled={!hasAnswer}
              onClick={submitAll}
              className="gap-1.5 bg-brand text-brand-foreground hover:bg-brand/90"
            >
              <Check className="size-3.5" />
              Submit answers
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={!hasAnswer}
              onClick={() => setStep((s) => s + 1)}
              className="gap-1"
            >
              Next
              <ChevronRight className="size-4" />
            </Button>
          )}
        </div>
    </InlineHitlCard>
  );
}

function PlanReviewForm({
  interrupt,
  onResolve,
}: {
  interrupt: BackendInterrupt;
  onResolve: (val: unknown) => void;
}) {
  const items = interrupt.fragment_plans ?? [];
  const [modes, setModes] = useState<Record<string, "cache" | "fresh" | "skip">>({});
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    const initial: Record<string, "cache" | "fresh" | "skip"> = {};
    items.forEach((fp, i) => {
      const fid = fp.fragment_id ?? `f${i + 1}`;
      initial[fid] = fp.use_cache ? "cache" : "fresh";
    });
    setModes(initial);
    setFeedback("");
  }, [interrupt]); // eslint-disable-line react-hooks/exhaustive-deps

  useHitlHotkeys(
    () => onResolve({ approved: true, modes, feedback: feedback.trim() }),
    () => onResolve({ approved: false, feedback: feedback.trim() }),
  );

  return (
    <InlineHitlCard>
      <div className="border-b border-border/70 bg-surface/60 px-4 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-wider text-warn">
            <ShieldAlert className="size-3.5" />
            Plan review · {items.length} step{items.length === 1 ? "" : "s"}
          </div>
          <span className="hidden font-mono text-[10.5px] text-muted-foreground opacity-70 sm:inline">
            Enter ↵ to approve · Esc to cancel
          </span>
        </div>
        <div className="mt-1 space-y-0.5 text-left">
          <h3 className="text-[15px] font-semibold">Review retrieval plan</h3>
          <p className="text-[12px] text-muted-foreground">
            {interrupt.plan_summary ||
              "Choose whether each sub-question should use cache, fetch fresh data, or be skipped."}
          </p>
        </div>
      </div>

        <div className="max-h-[55vh] space-y-2.5 overflow-y-auto px-5 py-4">
          {items.map((fp, i) => {
            const fid = fp.fragment_id ?? `f${i + 1}`;
            const mode = modes[fid] ?? (fp.use_cache ? "cache" : "fresh");
            return (
              <div key={fid} className="space-y-2 rounded-xl border border-border bg-card p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[10.5px] font-semibold text-brand">
                        {fid}
                      </span>
                      {fp.label && (
                        <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-muted-foreground">
                          {fp.label}
                        </span>
                      )}
                      {typeof fp.cache_score === "number" && (
                        <span className="rounded border border-hit/40 bg-hit/10 px-1.5 py-0.5 font-mono text-[9.5px] text-hit">
                          cache {(fp.cache_score * 100).toFixed(0)}%
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[13px] font-medium text-foreground">
                      {fp.fragment_query || fp.reason || "Sub-question"}
                    </div>
                    {fp.reason && fp.fragment_query && (
                      <p className="mt-0.5 text-[12px] text-muted-foreground">{fp.reason}</p>
                    )}
                  </div>
                </div>

                <div className="inline-flex rounded-md border border-border bg-surface p-0.5">
                  {(["cache", "fresh", "skip"] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      disabled={opt === "cache" && !fp.has_cache_response && !fp.use_cache}
                      onClick={() => setModes((prev) => ({ ...prev, [fid]: opt }))}
                      className={cn(
                        "rounded px-2.5 py-1 font-mono text-[10.5px] capitalize transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                        mode === opt
                          ? "bg-card text-foreground shadow-sm ring-1 ring-border"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {opt === "cache" ? "Use cache" : opt === "fresh" ? "Fetch fresh" : "Skip"}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}

          <div className="space-y-1.5 pt-1">
            <label className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
              Adjustments or feedback (optional)
            </label>
            <Textarea
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder="e.g. Include Q2 numbers as well or focus on cash flow…"
              rows={2}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border bg-surface/50 px-5 py-3">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => onResolve({ approved: false, feedback: feedback.trim() })}
          >
            <X className="size-3.5" />
            Reject
          </Button>
          <Button
            size="sm"
            className="gap-1.5 bg-brand text-brand-foreground hover:bg-brand/90"
            onClick={() => onResolve({ approved: true, modes, feedback: feedback.trim() })}
          >
            <Check className="size-3.5" />
            Approve plan
          </Button>
        </div>
    </InlineHitlCard>
  );
}

function ExecutionApprovalForm({
  interrupt,
  onResolve,
}: {
  interrupt: BackendInterrupt;
  onResolve: (val: unknown) => void;
}) {
  const tasks: GatedTask[] = interrupt.gated_tasks ?? [];
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [queries, setQueries] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    const initialChecked: Record<string, boolean> = {};
    const initialQueries: Record<string, string> = {};
    tasks.forEach((t, i) => {
      const fid = t.fragment_id ?? `t${i}`;
      initialChecked[fid] = true;
      initialQueries[fid] = t.query ?? "";
    });
    setChecked(initialChecked);
    setQueries(initialQueries);
    setFeedback("");
  }, [interrupt]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedIds = tasks.map((t, i) => t.fragment_id ?? `t${i}`).filter((fid) => checked[fid]);

  const submitApprove = () => {
    const query_overrides: Record<string, string> = {};
    tasks.forEach((t, i) => {
      const fid = t.fragment_id ?? `t${i}`;
      const edited = (queries[fid] ?? "").trim();
      if (edited && edited !== (t.query ?? "").trim()) {
        query_overrides[fid] = edited;
      }
    });
    onResolve({
      approved: true,
      selected_fragment_ids: selectedIds,
      query_overrides,
      feedback: feedback.trim(),
    });
  };

  useHitlHotkeys(
    selectedIds.length > 0 ? submitApprove : undefined,
    () => onResolve({ approved: false, feedback: feedback.trim() }),
  );

  return (
    <InlineHitlCard>
      <div className="border-b border-border/70 bg-surface/60 px-4 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-wider text-warn">
            <ShieldAlert className="size-3.5" />
            Tool execution checklist · {selectedIds.length}/{tasks.length} selected
          </div>
          <span className="hidden font-mono text-[10.5px] text-muted-foreground opacity-70 sm:inline">
            Enter ↵ to run · Esc to cancel
          </span>
        </div>
        <div className="mt-1 space-y-0.5 text-left">
          <h3 className="text-[15px] font-semibold">Approve tools to run</h3>
          <p className="text-[12px] text-muted-foreground">
            {interrupt.strategy_summary ||
              "Review, edit, or uncheck individual tasks before the agent executes them."}
          </p>
        </div>
      </div>

      <div className="max-h-[38vh] space-y-2.5 overflow-y-auto px-4 py-3">
          {tasks.map((t, i) => {
            const fid = t.fragment_id ?? `t${i}`;
            const isChecked = checked[fid] ?? true;
            return (
              <div
                key={fid}
                className={cn(
                  "space-y-2 rounded-xl border p-3 transition-colors",
                  isChecked ? "border-border bg-card" : "border-border/60 bg-surface/40 opacity-65",
                )}
              >
                <div className="flex items-start gap-2.5">
                  <Checkbox
                    className="mt-0.5"
                    checked={isChecked}
                    aria-label={`Include ${fid}`}
                    onCheckedChange={(v) => setChecked((prev) => ({ ...prev, [fid]: Boolean(v) }))}
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ActionIcon action={t.action} />
                      <span className="font-mono text-[11.5px] font-semibold text-foreground">
                        {t.action}
                      </span>
                      <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[9.5px] text-muted-foreground">
                        wave {t.wave ?? 1}
                      </span>
                      {t.scrape && (
                        <span className="rounded border border-hit/40 bg-hit/10 px-1.5 py-0.5 font-mono text-[9.5px] text-hit">
                          + scrape
                        </span>
                      )}
                      {(t.tools ?? []).map((tool) => (
                        <span
                          key={tool}
                          className="rounded bg-muted px-1.5 py-0.5 font-mono text-[9.5px] text-muted-foreground"
                        >
                          {tool}
                        </span>
                      ))}
                    </div>

                    {t.rationale && (
                      <p className="text-[12px] text-muted-foreground">
                        <span className="font-medium text-foreground/80">Why: </span>
                        {t.rationale}
                      </p>
                    )}

                    <Input
                      value={queries[fid] ?? ""}
                      onChange={(e) => setQueries((prev) => ({ ...prev, [fid]: e.target.value }))}
                      disabled={!isChecked}
                      className="h-8 font-mono text-[11.5px]"
                      aria-label={`Query for ${fid}`}
                    />

                    {t.instructions && (
                      <p className="rounded bg-surface px-2 py-1 text-[11px] text-muted-foreground">
                        {t.instructions}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          <div className="space-y-1.5 pt-1">
            <label className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
              Optional note
            </label>
            <Textarea
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder="Add constraints or instructions for the agent…"
              rows={2}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border/70 bg-surface/50 px-4 py-2.5">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 rounded-xl"
            onClick={() => onResolve({ approved: false, feedback: feedback.trim() })}
          >
            <X className="size-3.5" />
            Cancel run
          </Button>
          <Button
            size="sm"
            disabled={selectedIds.length === 0}
            className="gap-1.5 rounded-xl bg-brand text-brand-foreground hover:bg-brand/90"
            onClick={submitApprove}
          >
            <Check className="size-3.5" />
            Run selected ({selectedIds.length})
          </Button>
        </div>
    </InlineHitlCard>
  );
}
