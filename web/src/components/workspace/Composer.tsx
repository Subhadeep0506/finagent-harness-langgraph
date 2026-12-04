import { ArrowUp, AtSign, Building2, CalendarRange, FileStack, Square } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { COMPANIES } from "@/lib/sim/data";

export function Composer({ onSend, onStop, running }: { onSend: (text: string, force: boolean) => void; onStop: () => void; running: boolean }) {
  const [text, setText] = useState("");
  const [force, setForce] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  const insert = (token: string) => {
    const el = ref.current;
    const pos = el?.selectionStart ?? text.length;
    const before = text.slice(0, pos);
    const sep = before && !before.endsWith(" ") ? " " : "";
    const next = `${before}${sep}${token} ${text.slice(pos)}`;
    setText(next);
    requestAnimationFrame(() => {
      el?.focus();
      const c = (before + sep + token + " ").length;
      el?.setSelectionRange(c, c);
    });
  };

  const submit = () => {
    if (!text.trim() || running) return;
    onSend(text.trim(), force);
    setText("");
  };

  return (
    <div className="rounded-lg border border-border bg-card shadow-sm focus-within:border-ring">
      <textarea
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }}
        rows={3}
        placeholder="Ask about SEC filings — e.g. Compare long-term debt for @KEY @CFG @ZION in 2025Q3"
        aria-label="Research question"
        className="block w-full resize-none bg-transparent px-3.5 pt-3 text-[14px] outline-hidden placeholder:text-muted-foreground"
      />
      <div className="flex flex-wrap items-center gap-1.5 px-2.5 pb-2.5">
        <ChipPicker icon={<Building2 className="size-3.5" />} label="Company/Ticker" placeholder="Search companies…"
          items={COMPANIES.map((c) => ({ value: `@${c.ticker}`, label: `${c.ticker} · ${c.name}` }))} onPick={insert} />
        <ChipPicker icon={<CalendarRange className="size-3.5" />} label="FiscalYear" placeholder="Period…"
          items={["2025Q3", "2025Q2", "2025Q1", "FY2024", "FY2023"].map((p) => ({ value: p.startsWith("FY") ? p : p, label: p }))} onPick={insert} />
        <ChipPicker icon={<FileStack className="size-3.5" />} label="FilingType" placeholder="Filing type…"
          items={["10-K", "10-Q", "8-K"].map((f) => ({ value: f, label: f }))} onPick={insert} />
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Switch id="force-refresh" checked={force} onCheckedChange={setForce} />
          <Label htmlFor="force-refresh" className="text-[12px] font-normal text-muted-foreground">Force Refresh <span className="hidden xl:inline">(Bypass Semantic Cache)</span></Label>
          {running ? (
            <Button size="icon" variant="outline" onClick={onStop} aria-label="Stop"><Square className="size-3.5" /></Button>
          ) : (
            <Button size="icon" onClick={submit} disabled={!text.trim()} aria-label="Send"><ArrowUp className="size-4" /></Button>
          )}
        </div>
      </div>
    </div>
  );
}

function ChipPicker({ icon, label, placeholder, items, onPick }: { icon: React.ReactNode; label: string; placeholder: string; items: { value: string; label: string }[]; onPick: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="plain" size="plain" className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 font-mono text-[11px] text-muted-foreground hover:text-foreground">
          <AtSign className="size-3" />{icon}{label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command>
          <CommandInput placeholder={placeholder} />
          <CommandList>
            <CommandEmpty>No match.</CommandEmpty>
            <CommandGroup>
              {items.map((it) => (
                <CommandItem key={it.value} value={it.label} onSelect={() => { onPick(it.value); setOpen(false); }} className="font-mono text-xs">{it.label}</CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
