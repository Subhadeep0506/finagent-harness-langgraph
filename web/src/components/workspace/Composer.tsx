import { ArrowUp, AtSign, Building2, CalendarRange, FileStack, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { getEdgarFilters, searchCompanies } from "@/lib/api/client";
import type { ContextTag, EdgarCompany } from "@/lib/api/types";

function parsePeriodTag(period: string): { fy?: number; fp?: string } {
  const m = period.toUpperCase().match(/^(?:FY)?(\d{4})(Q[1-4]|FY)?$/);
  if (!m) return {};
  return { fy: Number(m[1]), fp: m[2] || "FY" };
}

export function Composer({
  onSend,
  onStop,
  running,
  draft,
}: {
  onSend: (text: string, force: boolean, tags: ContextTag[]) => void;
  onStop: () => void;
  running: boolean;
  draft?: { text: string; nonce: number } | null;
}) {
  const [text, setText] = useState("");
  const [force, setForce] = useState(false);
  const [tags, setTags] = useState<ContextTag[]>([]);
  const [companies, setCompanies] = useState<EdgarCompany[]>([]);
  const [periods, setPeriods] = useState<string[]>([
    "FY2025Q3",
    "FY2025Q2",
    "FY2025Q1",
    "FY2024",
    "FY2023",
  ]);
  const [forms, setForms] = useState<string[]>(["10-K", "10-Q", "8-K"]);

  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionRange, setMentionRange] = useState<{ start: number; end: number } | null>(null);
  const [mentionResults, setMentionResults] = useState<EdgarCompany[]>([]);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!draft) return;
    setText(draft.text);
    setMentionQuery(null);
    setMentionRange(null);
    requestAnimationFrame(() => {
      const el = ref.current;
      el?.focus();
      el?.setSelectionRange(draft.text.length, draft.text.length);
    });
  }, [draft]);

  useEffect(() => {
    void getEdgarFilters()
      .then((res) => {
        if (res.periods.length > 0) setPeriods(res.periods);
        if (res.forms.length > 0) setForms(res.forms);
      })
      .catch(() => { });
    void searchCompanies("", 20)
      .then(setCompanies)
      .catch(() => { });
  }, []);

  useEffect(() => {
    if (mentionQuery === null) {
      setMentionResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void searchCompanies(mentionQuery, 8)
        .then(setMentionResults)
        .catch(() => setMentionResults([]));
    }, 150);
    return () => window.clearTimeout(timer);
  }, [mentionQuery]);

  const addTag = (tag: ContextTag) => {
    setTags((prev) => {
      const exists = prev.some((t) => t.kind === tag.kind && t.label === tag.label);
      return exists ? prev : [...prev, tag];
    });
  };

  const removeTag = (index: number) => {
    setTags((prev) => prev.filter((_, i) => i !== index));
  };

  const insertToken = (token: string, tag: ContextTag) => {
    addTag(tag);
    const el = ref.current;
    const pos = el?.selectionStart ?? text.length;
    const before = text.slice(0, pos);
    const sep = before && !before.endsWith(" ") ? " " : "";
    const next = `${before}${sep}${token} ${text.slice(pos)}`;
    setText(next);
    setMentionQuery(null);
    setMentionRange(null);
    requestAnimationFrame(() => {
      el?.focus();
      const c = (before + sep + token + " ").length;
      el?.setSelectionRange(c, c);
    });
  };

  const applyMention = (company: EdgarCompany) => {
    const token = `@${company.name}`;
    addTag({ kind: "company", label: company.name, cik: company.cik });
    const el = ref.current;
    if (mentionRange) {
      const before = text.slice(0, mentionRange.start);
      const after = text.slice(mentionRange.end);
      const next = `${before}${token} ${after.trimStart()}`;
      setText(next);
      requestAnimationFrame(() => {
        el?.focus();
        const c = `${before}${token} `.length;
        el?.setSelectionRange(c, c);
      });
    } else {
      insertToken(token, { kind: "company", label: company.name, cik: company.cik });
    }
    setMentionQuery(null);
    setMentionRange(null);
  };

  const handleChange = (value: string, cursor: number) => {
    setText(value);
    const beforeCursor = value.slice(0, cursor);
    const match = beforeCursor.match(/(?:^|\s)@([^\s@]{1,40})$/);
    if (match) {
      const q = match[1];
      setMentionQuery(q);
      setMentionRange({ start: cursor - q.length - 1, end: cursor });
    } else {
      setMentionQuery(null);
      setMentionRange(null);
    }
  };

  const submit = () => {
    if (!text.trim() || running) return;
    onSend(text.trim(), force, tags);
    setText("");
    setTags([]);
    setMentionQuery(null);
    setMentionRange(null);
  };

  return (
    <div className="relative rounded-xl border border-border/80 bg-card/75 shadow-lg backdrop-blur-xl focus-within:border-ring">
      {mentionQuery !== null && mentionResults.length > 0 && (
        <div
          role="listbox"
          aria-label="Matching companies"
          className="absolute bottom-full left-0 z-20 mb-1.5 w-full max-w-md overflow-hidden rounded-xl border border-border bg-popover shadow-lg"
        >
          <div className="border-b border-border px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Companies matching “{mentionQuery}”
          </div>
          <ul className="max-h-56 overflow-y-auto py-1">
            {mentionResults.map((c) => (
              <li key={c.cik}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyMention(c);
                  }}
                  className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-[12.5px] hover:bg-accent"
                >
                  <span className="truncate font-medium text-foreground">{c.name}</span>
                  <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                    CIK {c.cik}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1 px-3 pt-2.5">
          {tags.map((tag, i) => (
            <span
              key={`${tag.kind}-${tag.label}-${i}`}
              className="inline-flex items-center gap-1 rounded border border-brand/40 bg-brand/10 px-1.5 py-0.5 font-mono text-[10.5px] text-foreground"
            >
              <span className="text-[9.5px] uppercase text-muted-foreground">{tag.kind}:</span>
              {tag.label}
              <button
                type="button"
                aria-label={`Remove ${tag.label}`}
                onClick={() => removeTag(i)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="size-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      <textarea
        ref={ref}
        value={text}
        onChange={(e) => handleChange(e.target.value, e.target.selectionStart)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && mentionQuery !== null) {
            setMentionQuery(null);
            setMentionRange(null);
            return;
          }
          if (e.key === "Enter" && !e.shiftKey) {
            if (mentionQuery !== null && mentionResults.length > 0) {
              e.preventDefault();
              applyMention(mentionResults[0]);
              return;
            }
            e.preventDefault();
            submit();
          }
        }}
        rows={3}
        placeholder="Ask about SEC filings — type @apple to search companies, e.g. @APPLE INC. @FY2023Q2 @10-K what was gross income?"
        aria-label="Research question"
        className="block w-full resize-none bg-transparent px-3.5 pt-3 text-[14px] outline-hidden placeholder:text-muted-foreground"
      />
      <div className="flex flex-wrap items-center gap-1.5 px-2.5 pb-2.5">
        <CompanyPicker
          initialCompanies={companies}
          onPick={(c) => insertToken(`@${c.name}`, { kind: "company", label: c.name, cik: c.cik })}
        />
        <ChipPicker
          icon={<CalendarRange className="size-3.5" />}
          label="FiscalYear"
          placeholder="Period…"
          items={periods.map((p) => ({ value: `@${p}`, label: p }))}
          onPick={(val) => {
            const label = val.replace(/^@/, "");
            const { fy, fp } = parsePeriodTag(label);
            insertToken(val, { kind: "period", label, fy, fp });
          }}
        />
        <ChipPicker
          icon={<FileStack className="size-3.5" />}
          label="FilingType"
          placeholder="Filing type…"
          items={forms.map((f) => ({ value: `@${f}`, label: f }))}
          onPick={(val) => {
            const label = val.replace(/^@/, "");
            insertToken(val, { kind: "filing", label, form: label });
          }}
        />
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Switch id="force-refresh" checked={force} onCheckedChange={setForce} />
          <Label htmlFor="force-refresh" className="text-[12px] font-normal text-muted-foreground">
            Force Refresh <span className="hidden xl:inline">(Bypass Semantic Cache)</span>
          </Label>
          {running ? (
            <Button size="icon" variant="outline" onClick={onStop} aria-label="Stop">
              <Square className="size-3.5" />
            </Button>
          ) : (
            <Button size="icon" onClick={submit} disabled={!text.trim()} aria-label="Send">
              <ArrowUp className="size-4" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function CompanyPicker({
  initialCompanies,
  onPick,
}: {
  initialCompanies: EdgarCompany[];
  onPick: (c: EdgarCompany) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<EdgarCompany[]>(initialCompanies);

  useEffect(() => {
    setResults(initialCompanies);
  }, [initialCompanies]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void searchCompanies(query, 15)
        .then(setResults)
        .catch(() => { });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [query, open]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="plain"
          size="plain"
          className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
        >
          <AtSign className="size-3" />
          <Building2 className="size-3.5" />
          Company
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Search company or CIK…"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>No matching companies.</CommandEmpty>
            <CommandGroup>
              {results.map((c) => (
                <CommandItem
                  key={c.cik}
                  value={c.cik}
                  onSelect={() => {
                    onPick(c);
                    setOpen(false);
                    setQuery("");
                  }}
                  className="flex items-center justify-between gap-2 font-mono text-xs"
                >
                  <span className="truncate">{c.name}</span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">{c.cik}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function ChipPicker({
  icon,
  label,
  placeholder,
  items,
  onPick,
}: {
  icon: React.ReactNode;
  label: string;
  placeholder: string;
  items: { value: string; label: string }[];
  onPick: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="plain"
          size="plain"
          className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
        >
          <AtSign className="size-3" />
          {icon}
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command>
          <CommandInput placeholder={placeholder} />
          <CommandList>
            <CommandEmpty>No match.</CommandEmpty>
            <CommandGroup>
              {items.map((it) => (
                <CommandItem
                  key={it.value}
                  value={it.label}
                  onSelect={() => {
                    onPick(it.value);
                    setOpen(false);
                  }}
                  className="font-mono text-xs"
                >
                  {it.label}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
