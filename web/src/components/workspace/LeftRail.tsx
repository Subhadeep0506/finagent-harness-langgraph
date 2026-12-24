import { Link } from "@tanstack/react-router";
import {
  CalendarRange,
  ChevronsLeft,
  ChevronsRight,
  MessageSquareText,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useActiveThread, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

import { ConfirmDeleteDialog } from "./ConfirmDeleteDialog";
import { ProfileMenu } from "./ProfileMenu";

export function LeftRail() {
  const collapsed = useStore((s) => s.leftCollapsed);
  const toggle = useStore((s) => s.toggleLeft);
  const threads = useStore((s) => s.threads);
  const activeId = useStore((s) => s.activeThreadId);
  const setActive = useStore((s) => s.setActiveThread);
  const newThread = useStore((s) => s.newThread);
  const deleteThread = useStore((s) => s.deleteThread);
  const removeEntity = useStore((s) => s.removeEntity);
  const removePeriod = useStore((s) => s.removePeriod);
  const active = useActiveThread();
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);

  const groups = Array.from(new Set(threads.map((t) => t.group)));

  if (collapsed) {
    return (
      <aside className="flex w-14 shrink-0 flex-col items-center gap-2 rounded-2xl bg-rail py-3">
        <Logo small />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" onClick={toggle} aria-label="Expand sidebar">
              <ChevronsRight className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">Expand</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline" size="icon" onClick={newThread} aria-label="New research">
              <Plus className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">New research</TooltipContent>
        </Tooltip>
        <div className="flex-1" />
        <ProfileMenu compact />
      </aside>
    );
  }

  return (
    <aside className="flex w-60 shrink-0 flex-col overflow-hidden rounded-2xl bg-rail">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-3">
        <Logo />
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          onClick={toggle}
          aria-label="Collapse sidebar"
        >
          <ChevronsLeft className="size-4" />
        </Button>
      </div>
      <div className="p-3">
        <Button
          onClick={newThread}
          variant="outline"
          size="sm"
          className="w-full justify-start gap-2 rounded-xl"
        >
          <Plus className="size-4" />
          New research
        </Button>
      </div>
      <ScrollArea className="min-h-0 min-w-0 flex-1">
        <div className="w-full min-w-0 space-y-4 px-2 pb-3">
          {groups.map((g) => (
            <div key={g} className="min-w-0">
              <div className="px-2 pb-1 text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                {g}
              </div>
              <ul className="min-w-0 space-y-0.5">
                {threads
                  .filter((t) => t.group === g)
                  .map((t) => (
                    <li
                      key={t.id}
                      className={cn(
                        "group flex w-full min-w-0 items-start gap-1 rounded-xl px-2.5 py-2 transition-colors hover:bg-accent",
                        t.id === activeId && "bg-accent",
                      )}
                    >
                      <Button
                        variant="plain"
                        size="plain"
                        onClick={() => setActive(t.id)}
                        className="flex min-w-0 flex-1 flex-col items-stretch justify-start gap-0 whitespace-normal text-left"
                      >
                        <div className="flex min-w-0 items-start gap-1.5">
                          <MessageSquareText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                          <span
                            className="min-w-0 flex-1 line-clamp-2 break-words text-[13px] leading-snug"
                            title={t.title}
                          >
                            {t.title}
                          </span>
                        </div>
                        {t.tickers.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1 pl-5">
                            {t.tickers.slice(0, 4).map((tk) => (
                              <span
                                key={tk}
                                className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                              >
                                {tk}
                              </span>
                            ))}
                          </div>
                        )}
                      </Button>
                      <Button
                        variant="plain"
                        size="plain"
                        aria-label={`Delete ${t.title}`}
                        onClick={() => setPendingDelete({ id: t.id, title: t.title })}
                        className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground/70 transition-colors group-hover:text-muted-foreground hover:text-negative focus-visible:text-negative"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </div>
      </ScrollArea>

      <section className="px-3 pb-3 pt-1" aria-label="Active entity pinboard">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
            Active context
          </span>
          <span className="font-mono text-[10px] text-muted-foreground">memory</span>
        </div>
        {active && active.entities.length > 0 ? (
          <ul className="space-y-1">
            {active.entities.map((e) => (
              <li
                key={e.ticker}
                className="flex min-w-0 items-center gap-2 rounded border border-border bg-surface px-2 py-1"
              >
                <span className="w-11 shrink-0 font-mono text-xs font-semibold text-brand">
                  {e.ticker}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[11.5px]" title={e.name}>
                    {e.name}
                  </div>
                  <div className="tnum truncate font-mono text-[10px] text-muted-foreground">
                    CIK {e.cik}
                  </div>
                </div>
                <Button
                  variant="plain"
                  size="plain"
                  aria-label={`Unpin ${e.ticker}`}
                  onClick={() => removeEntity(e.ticker)}
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3" />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[11.5px] text-muted-foreground">
            Companies you ask about appear here, so follow-ups like “their debt” resolve to them.
          </p>
        )}
        {active && active.periods.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {active.periods.map((p) => (
              <span
                key={p}
                className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 font-mono text-[10.5px]"
              >
                <CalendarRange className="size-3 text-muted-foreground" />
                {p}
                <Button
                  variant="plain"
                  size="plain"
                  aria-label={`Remove ${p}`}
                  onClick={() => removePeriod(p)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="size-2.5" />
                </Button>
              </span>
            ))}
          </div>
        )}
      </section>
      <div className="p-2">
        <ProfileMenu />
      </div>

      <ConfirmDeleteDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        subject="session"
        itemName={pendingDelete?.title ?? ""}
        onConfirm={() => {
          if (pendingDelete) deleteThread(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </aside>
  );
}

function Logo({ small }: { small?: boolean }) {
  return (
    <Link to="/" className="flex min-w-0 items-center gap-2 transition-opacity hover:opacity-85">
      <div className="grid size-7 shrink-0 place-items-center rounded bg-brand font-mono text-sm font-bold text-brand-foreground">
        P
      </div>
      {!small && (
        <div className="min-w-0 leading-tight">
          <div className="truncate text-sm font-semibold tracking-tight">Provenance</div>
          <div className="truncate font-mono text-[9.5px] text-muted-foreground">
            SEC research agent
          </div>
        </div>
      )}
    </Link>
  );
}
