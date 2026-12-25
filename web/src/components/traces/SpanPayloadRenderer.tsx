import { Check, ChevronDown, ChevronRight, Copy, ExternalLink, Terminal } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MarkdownContent } from "@/components/workspace/MarkdownContent";
import type { TraceSpanOut } from "@/lib/api/traces";
import { cn } from "@/lib/utils";

import { toYaml } from "./format";

export type PayloadViewMode = "rendered" | "json" | "yaml";

function CopyBtn({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
      onClick={() => {
        navigator.clipboard?.writeText(value).catch(() => { });
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
      {copied ? "Copied" : label}
    </Button>
  );
}

function tryParseJson(str: string): unknown | null {
  const trimmed = str.trim();
  if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function isUniformObjectArray(arr: unknown[]): arr is Record<string, unknown>[] {
  if (arr.length === 0) return false;
  return arr.every((item) => item !== null && typeof item === "object" && !Array.isArray(item));
}

function ObjectTable({ rows }: { rows: Record<string, unknown>[] }) {
  const columns = Array.from(
    new Set(rows.slice(0, 50).flatMap((r) => Object.keys(r))),
  ).slice(0, 12);

  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-left text-[11.5px]">
        <thead className="border-b border-border bg-muted/50 font-mono text-[10.5px] text-muted-foreground">
          <tr>
            {columns.map((col) => (
              <th key={col} className="whitespace-nowrap px-2.5 py-1.5 font-medium">
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border font-mono">
          {rows.slice(0, 50).map((row, i) => (
            <tr key={i} className="hover:bg-muted/30">
              {columns.map((col) => {
                const v = row[col];
                const cell =
                  v === null || v === undefined
                    ? "—"
                    : typeof v === "object"
                      ? JSON.stringify(v)
                      : String(v);
                return (
                  <td
                    key={col}
                    className="max-w-[260px] truncate px-2.5 py-1.5 align-top text-foreground"
                    title={cell}
                  >
                    {cell}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > 50 && (
        <div className="border-t border-border bg-muted/30 px-2.5 py-1 text-[10.5px] text-muted-foreground">
          Showing first 50 of {rows.length} rows
        </div>
      )}
    </div>
  );
}

function isFlatObjectArray(arr: unknown[]): arr is Record<string, unknown>[] {
  if (arr.length === 0) return false;
  return arr.every((item) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return false;
    const vals = Object.values(item as Record<string, unknown>);
    if (vals.length > 8) return false;
    return vals.every((v) => v === null || v === undefined || typeof v !== "object");
  });
}

function summarizeItem(item: unknown, index: number): string {
  if (item && typeof item === "object" && !Array.isArray(item)) {
    const rec = item as Record<string, unknown>;
    const id = rec.task_id ?? rec.fragment_id ?? rec.id ?? rec.name ?? rec.action;
    const extra = rec.action && rec.action !== id ? ` · ${rec.action}` : "";
    if (id !== undefined && id !== null && String(id).trim() !== "") {
      return `[${index}] ${String(id)}${extra}`;
    }
    return `[${index}] {${Object.keys(rec).length} keys}`;
  }
  return `[${index}]`;
}

function BranchCollapsible({
  label,
  meta,
  defaultOpen = true,
  children,
}: {
  label: string;
  meta?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 font-mono text-[11px] text-foreground hover:bg-muted/60"
      >
        {open ? (
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
        )}
        <span className="font-medium">{label}</span>
        {meta && <span className="text-[10px] text-muted-foreground">{meta}</span>}
      </button>
      {open && (
        <div className="ml-2.5 space-y-1.5 border-l border-muted-foreground/35 pl-3">
          {children}
        </div>
      )}
    </div>
  );
}

function GenericValue({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (value === null || value === undefined) {
    return <span className="font-mono text-xs text-muted-foreground italic">null</span>;
  }
  if (typeof value === "boolean") {
    return (
      <Badge
        variant="outline"
        className={cn(
          "h-4 px-1.5 font-mono text-[10px]",
          value
            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            : "border-border text-muted-foreground",
        )}
      >
        {String(value)}
      </Badge>
    );
  }
  if (typeof value === "number") {
    return <span className="font-mono text-xs text-sky-600 dark:text-sky-400">{value}</span>;
  }
  if (typeof value === "string") {
    const parsed = tryParseJson(value);
    if (parsed !== null) {
      return <GenericValue value={parsed} depth={depth} />;
    }
    if (value.includes("\n") || value.length > 160) {
      return (
        <div className="rounded-xl border border-border bg-muted/30 px-2.5 py-2 text-xs leading-relaxed">
          <MarkdownContent text={value} />
        </div>
      );
    }
    return <span className="break-words text-xs text-foreground">{value}</span>;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return <span className="font-mono text-xs text-muted-foreground">[]</span>;
    }
    // Use compact table only for flat primitive arrays (like SQL rows)
    if (isFlatObjectArray(value) && value.length >= 2) {
      return <ObjectTable rows={value} />;
    }
    return (
      <div className="space-y-1.5">
        {value.map((item, i) => {
          const isComplex = item !== null && typeof item === "object";
          if (isComplex) {
            const count = Array.isArray(item)
              ? `${item.length} items`
              : `${Object.keys(item as object).length} keys`;
            return (
              <BranchCollapsible
                key={i}
                label={summarizeItem(item, i)}
                meta={count}
                defaultOpen={depth < 2 && value.length <= 5}
              >
                <GenericValue value={item} depth={depth + 1} />
              </BranchCollapsible>
            );
          }
          return (
            <div key={i} className="flex items-start gap-2 text-xs">
              <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">[{i}]</span>
              <GenericValue value={item} depth={depth + 1} />
            </div>
          );
        })}
      </div>
    );
  }

  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) {
    return <span className="font-mono text-xs text-muted-foreground">{"{}"}</span>;
  }

  return (
    <div className={cn(depth === 0 ? "space-y-2" : "space-y-1.5")}>
      {entries.map(([k, v]) => {
        const isComplex = v !== null && typeof v === "object";
        const isEmpty =
          isComplex && (Array.isArray(v) ? v.length === 0 : Object.keys(v as object).length === 0);
        if (isComplex && !isEmpty) {
          const meta = Array.isArray(v)
            ? `(${v.length})`
            : `(${Object.keys(v as object).length} keys)`;
          const inner = (
            <BranchCollapsible label={k} meta={meta} defaultOpen={depth < 1}>
              <GenericValue value={v} depth={depth + 1} />
            </BranchCollapsible>
          );
          return depth === 0 ? (
            <div key={k} className="rounded-xl border border-border bg-background/60 p-2.5">
              {inner}
            </div>
          ) : (
            <div key={k}>{inner}</div>
          );
        }
        return (
          <div
            key={k}
            className={cn(
              depth === 0
                ? "rounded-xl border border-border bg-background/60 p-2.5"
                : "flex flex-wrap items-baseline gap-1.5",
            )}
          >
            <span className="font-mono text-[11px] font-medium text-muted-foreground">{k}:</span>
            <div className={cn(depth === 0 ? "mt-1" : "inline-block min-w-0")}>
              <GenericValue value={v} depth={depth + 1} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

interface ContentBlock {
  kind: "thinking" | "text" | "raw";
  value: unknown;
}

function extractContentBlocks(content: unknown): ContentBlock[] {
  if (Array.isArray(content)) {
    const blocks: ContentBlock[] = [];
    for (const item of content) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const rec = item as Record<string, unknown>;
        if (rec.type === "thinking" || typeof rec.thinking === "string") {
          blocks.push({ kind: "thinking", value: rec.thinking ?? rec.text ?? rec });
          continue;
        }
        if (typeof rec.text === "string") {
          blocks.push({ kind: "text", value: rec.text });
          continue;
        }
      }
      if (typeof item === "string") {
        blocks.push({ kind: "text", value: item });
        continue;
      }
      blocks.push({ kind: "raw", value: item });
    }
    return blocks;
  }
  if (typeof content === "string") {
    return [{ kind: "text", value: content }];
  }
  return [{ kind: "raw", value: content }];
}

function RenderedBlock({ block }: { block: ContentBlock }) {
  const [thinkOpen, setThinkOpen] = useState(false);

  if (block.kind === "thinking") {
    const text = typeof block.value === "string" ? block.value : JSON.stringify(block.value, null, 2);
    return (
      <div className="rounded-xl border border-border bg-muted/40">
        <button
          type="button"
          onClick={() => setThinkOpen((o) => !o)}
          className="flex w-full cursor-pointer items-center gap-1.5 px-2.5 py-1.5 font-mono text-[10px] uppercase text-muted-foreground hover:text-foreground"
        >
          {thinkOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          Thinking
        </button>
        {thinkOpen && (
          <div className="border-t border-border px-2.5 py-2 text-xs text-muted-foreground">
            <MarkdownContent text={text} />
          </div>
        )}
      </div>
    );
  }

  if (block.kind === "text" && typeof block.value === "string") {
    const parsed = tryParseJson(block.value);
    if (parsed !== null) {
      return <GenericValue value={parsed} depth={0} />;
    }
    return <MarkdownContent text={block.value} />;
  }

  return <GenericValue value={block.value} depth={0} />;
}

function ChatBubble({ role, content }: { role: string; content: unknown }) {
  const normalized = role.toLowerCase();
  const isSystem = normalized.includes("system");
  const isAi = normalized.includes("ai") || normalized.includes("assistant");
  const blocks = extractContentBlocks(content);
  const previewText = blocks
    .map((b) => (typeof b.value === "string" ? b.value : JSON.stringify(b.value)))
    .join(" ");
  const [expanded, setExpanded] = useState(!isSystem || previewText.length < 320);

  const badgeClass = isSystem
    ? "border-slate-500/30 bg-slate-500/10 text-slate-600 dark:text-slate-300"
    : isAi
      ? "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300"
      : "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";

  return (
    <div className="rounded-xl border border-border bg-background/70">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              "shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase",
              badgeClass,
            )}
          >
            {role}
          </span>
          {!expanded && (
            <span className="truncate text-xs text-muted-foreground">
              {previewText.slice(0, 90)}…
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        )}
      </button>
      {expanded && (
        <div className="space-y-2.5 border-t border-border px-3 py-2.5 text-xs leading-relaxed">
          {blocks.map((block, idx) => (
            <RenderedBlock key={idx} block={block} />
          ))}
        </div>
      )}
    </div>
  );
}

function renderLlmPayload(data: Record<string, unknown>) {
  if (Array.isArray(data.messages)) {
    const flat = data.messages.flatMap((batch) => (Array.isArray(batch) ? batch : [batch]));
    return (
      <div className="space-y-2.5">
        {flat.map((m, i) => {
          if (m && typeof m === "object") {
            const msg = m as Record<string, unknown>;
            return <ChatBubble key={i} role={String(msg.role ?? "message")} content={msg.content ?? msg} />;
          }
          return <ChatBubble key={i} role="message" content={m} />;
        })}
      </div>
    );
  }
  if (Array.isArray(data.generations)) {
    return (
      <div className="space-y-2.5">
        {data.generations.map((g, i) => {
          if (g && typeof g === "object") {
            const gen = g as Record<string, unknown>;
            return <ChatBubble key={i} role={String(gen.role ?? "assistant")} content={gen.content ?? gen} />;
          }
          return <ChatBubble key={i} role="assistant" content={g} />;
        })}
      </div>
    );
  }
  return <GenericValue value={data} />;
}

function renderToolPayload(data: Record<string, unknown>) {
  const outputObj =
    data.output && typeof data.output === "object" && !Array.isArray(data.output)
      ? (data.output as Record<string, unknown>)
      : data;

  const hasRows = Array.isArray(outputObj.rows) && isUniformObjectArray(outputObj.rows);
  const hasCode = typeof outputObj.code === "string" || typeof outputObj.stdout === "string";
  const results = Array.isArray(outputObj.results)
    ? outputObj.results
    : Array.isArray(outputObj.sources)
      ? outputObj.sources
      : null;

  if (hasRows || typeof outputObj.sql === "string") {
    return (
      <div className="space-y-3">
        {typeof data.summary === "string" && (
          <div className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-xs">
            {data.summary}
          </div>
        )}
        {typeof outputObj.sql === "string" && (
          <div>
            <div className="mb-1 font-mono text-[10.5px] uppercase text-muted-foreground">SQL</div>
            <pre className="overflow-x-auto rounded-xl border border-border bg-muted/40 p-2.5 font-mono text-[11px]">
              {outputObj.sql}
            </pre>
          </div>
        )}
        {hasRows && (
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="font-mono text-[10.5px] uppercase text-muted-foreground">Rows</span>
              <Badge variant="secondary" className="h-4 font-mono text-[10px]">
                {(outputObj.rows as unknown[]).length} rows
              </Badge>
            </div>
            <ObjectTable rows={outputObj.rows as Record<string, unknown>[]} />
          </div>
        )}
      </div>
    );
  }

  if (hasCode) {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          {outputObj.exit_code !== undefined && (
            <Badge
              variant={outputObj.exit_code === 0 ? "secondary" : "destructive"}
              className="h-5 font-mono text-[10.5px]"
            >
              exit {String(outputObj.exit_code)}
            </Badge>
          )}
          {outputObj.sandbox_id && (
            <Badge variant="outline" className="h-5 font-mono text-[10.5px]">
              {String(outputObj.sandbox_id)}
            </Badge>
          )}
        </div>
        {typeof outputObj.code === "string" && (
          <div>
            <div className="mb-1 font-mono text-[10.5px] uppercase text-muted-foreground">Code</div>
            <pre className="overflow-x-auto rounded-xl border border-border bg-muted/40 p-2.5 font-mono text-[11px]">
              {outputObj.code}
            </pre>
          </div>
        )}
        {typeof outputObj.stdout === "string" && outputObj.stdout && (
          <div>
            <div className="mb-1 flex items-center gap-1 font-mono text-[10.5px] uppercase text-muted-foreground">
              <Terminal className="size-3" /> stdout
            </div>
            <pre className="overflow-x-auto rounded-xl border border-border bg-muted/40 p-2.5 font-mono text-[11px]">
              {outputObj.stdout}
            </pre>
          </div>
        )}
        {typeof outputObj.stderr === "string" && outputObj.stderr && (
          <div>
            <div className="mb-1 font-mono text-[10.5px] uppercase text-destructive">stderr</div>
            <pre className="overflow-x-auto rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 font-mono text-[11px] text-destructive">
              {outputObj.stderr}
            </pre>
          </div>
        )}
      </div>
    );
  }

  if (results && isUniformObjectArray(results)) {
    return (
      <div className="space-y-2">
        {results.map((item, i) => (
          <div key={i} className="rounded-xl border border-border bg-background/70 p-2.5 text-xs">
            <div className="flex items-start justify-between gap-2">
              <span className="font-medium text-foreground">
                {String(item.title ?? item.name ?? item.url ?? `Result ${i + 1}`)}
              </span>
              {typeof item.url === "string" && (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 text-primary hover:underline"
                >
                  <ExternalLink className="size-3.5" />
                </a>
              )}
            </div>
            {typeof item.snippet === "string" && (
              <p className="mt-1 text-[11.5px] text-muted-foreground">{item.snippet}</p>
            )}
          </div>
        ))}
      </div>
    );
  }

  return <GenericValue value={data} />;
}

function renderNodePayload(data: Record<string, unknown>) {
  // Planner form tasks
  const form =
    data.planner_form && typeof data.planner_form === "object"
      ? (data.planner_form as Record<string, unknown>)
      : null;
  if (form && Array.isArray(form.tasks)) {
    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap gap-1.5 font-mono text-[10.5px]">
          <Badge variant="outline">curator: {form.run_curator === false ? "off" : "on"}</Badge>
          <Badge variant="outline">
            cache_write: {form.run_cache_write === false ? "off" : "on"}
          </Badge>
          {Boolean(form.requires_computation) && <Badge variant="secondary">computation</Badge>}
          {Boolean(form.requires_live_web) && <Badge variant="secondary">live web</Badge>}
        </div>
        {(form.tasks as Record<string, unknown>[]).map((t, i) => (
          <div key={i} className="rounded-xl border border-border bg-background/70 p-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge className="h-4 px-1.5 font-mono text-[10px]">{String(t.fragment_id ?? t.task_id ?? i)}</Badge>
              <Badge variant="outline" className="h-4 px-1.5 font-mono text-[10px]">
                {String(t.action ?? "")}
              </Badge>
              <Badge variant="secondary" className="h-4 px-1.5 font-mono text-[10px]">
                {String(t.mode ?? "parallel")}
              </Badge>
              {Array.isArray(t.tools) && t.tools.length > 0 && (
                <span className="font-mono text-[10.5px] text-muted-foreground">
                  [{(t.tools as string[]).join(", ")}]
                </span>
              )}
            </div>
            <p className="mt-1.5 text-xs text-foreground">{String(t.query ?? "")}</p>
            {typeof t.rationale === "string" && t.rationale && (
              <p className="mt-1 text-[11px] text-muted-foreground">{t.rationale}</p>
            )}
          </div>
        ))}
      </div>
    );
  }

  // Curator answer
  if (typeof data.answer === "string" && data.answer.length > 0) {
    return (
      <div className="space-y-3">
        <div className="rounded-xl border border-border bg-background/70 p-3 text-xs leading-relaxed">
          <MarkdownContent text={data.answer} />
        </div>
        {Array.isArray(data.citations) && data.citations.length > 0 && (
          <div>
            <div className="mb-1 font-mono text-[10.5px] uppercase text-muted-foreground">
              Citations ({data.citations.length})
            </div>
            <GenericValue value={data.citations} depth={1} />
          </div>
        )}
      </div>
    );
  }

  return <GenericValue value={data} />;
}

export function SpanPayloadRenderer({
  span,
  data,
  emptyLabel,
  viewMode,
  onViewModeChange,
}: {
  span: TraceSpanOut;
  data: unknown;
  emptyLabel: string;
  viewMode: PayloadViewMode;
  onViewModeChange: (mode: PayloadViewMode) => void;
}) {
  if (data === null || data === undefined) {
    return (
      <div className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
        {emptyLabel}
      </div>
    );
  }

  const jsonText = JSON.stringify(data, null, 2);
  const yamlText = viewMode === "yaml" ? toYaml(data) : "";
  const copyValue = viewMode === "yaml" ? yamlText : jsonText;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <Select value={viewMode} onValueChange={(v) => onViewModeChange(v as PayloadViewMode)}>
          <SelectTrigger className="h-7 w-32 text-xs" aria-label="Payload view format">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="rendered" className="text-xs">
              Rendered
            </SelectItem>
            <SelectItem value="json" className="text-xs">
              JSON
            </SelectItem>
            <SelectItem value="yaml" className="text-xs">
              YAML
            </SelectItem>
          </SelectContent>
        </Select>
        <CopyBtn value={copyValue} label={`Copy ${viewMode === "yaml" ? "YAML" : "JSON"}`} />
      </div>

      {viewMode === "json" && (
        <pre className="max-h-[520px] overflow-auto rounded-xl border border-border bg-muted/40 p-3 font-mono text-[11.5px] leading-relaxed text-foreground">
          {jsonText}
        </pre>
      )}

      {viewMode === "yaml" && (
        <pre className="max-h-[520px] overflow-auto rounded-xl border border-border bg-muted/40 p-3 font-mono text-[11.5px] leading-relaxed text-foreground">
          {yamlText}
        </pre>
      )}

      {viewMode === "rendered" &&
        (typeof data === "object" && !Array.isArray(data)
          ? span.span_type === "state"
            ? <GenericValue value={data} depth={0} />
            : span.span_type === "llm"
              ? renderLlmPayload(data as Record<string, unknown>)
              : span.span_type === "tool"
                ? renderToolPayload(data as Record<string, unknown>)
                : renderNodePayload(data as Record<string, unknown>)
          : <GenericValue value={data} />)}
    </div>
  );
}
