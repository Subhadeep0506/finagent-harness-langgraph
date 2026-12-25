import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

interface MarkdownContentProps {
  text: string;
  renderCitation?: (n: number, key: string) => ReactNode;
  className?: string;
}

function renderInline(
  line: string,
  renderCitation?: (n: number, key: string) => ReactNode,
  keyPrefix = "i",
): ReactNode[] {
  const pattern =
    /(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\[\d+\])/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith("***") && token.endsWith("***") && token.length > 6) {
      parts.push(
        <strong key={key} className="font-semibold italic text-foreground">
          {renderInline(token.slice(3, -3), renderCitation, `${key}bi`)}
        </strong>,
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={key} className="font-semibold text-foreground">
          {renderInline(token.slice(2, -2), renderCitation, `${key}b`)}
        </strong>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <em key={key} className="italic">
          {renderInline(token.slice(1, -1), renderCitation, `${key}em`)}
        </em>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={key}
          className="rounded bg-code px-1 py-0.5 font-mono text-[12px] text-foreground"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (match[2] && match[3]) {
      parts.push(
        <a
          key={key}
          href={match[3]}
          target="_blank"
          rel="noreferrer"
          className="text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand"
        >
          {match[2]}
        </a>,
      );
    } else {
      const cm = token.match(/^\[(\d+)\]$/);
      if (cm && renderCitation) {
        parts.push(renderCitation(Number(cm[1]), key));
      } else {
        parts.push(token);
      }
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

export function MarkdownContent({ text, renderCitation, className }: MarkdownContentProps) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (line.trim().startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="overflow-x-auto rounded-xl border border-border bg-code p-3 font-mono text-[12px] leading-relaxed"
        >
          {codeLines.join("\n")}
        </pre>,
      );
      continue;
    }

    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      blocks.push(<hr key={`hr-${i}`} className="border-t border-border/70" />);
      i += 1;
      continue;
    }

    const heading = line.match(/^\s*(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const cls =
        level === 1
          ? "text-lg font-semibold tracking-tight text-foreground"
          : level === 2
            ? "text-[15.5px] font-semibold tracking-tight text-foreground"
            : level === 3
              ? "text-[14.5px] font-semibold text-foreground"
              : level === 4
                ? "text-[14px] font-semibold text-foreground"
                : "text-[13.5px] font-semibold text-foreground/95";
      blocks.push(
        <div key={`h-${i}`} className={cn("pt-1", cls)}>
          {renderInline(heading[2], renderCitation, `h${i}`)}
        </div>,
      );
      i += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="border-l-2 border-brand/50 pl-3 text-[13.5px] italic leading-relaxed text-muted-foreground"
        >
          {renderInline(quoteLines.join(" "), renderCitation, `bq${i}`)}
        </blockquote>,
      );
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="overflow-x-auto rounded-xl border border-border">
          <table className="tnum w-full border-collapse text-[12.5px]">
            <thead className="bg-surface">
              <tr>
                {headers.map((h, ci) => (
                  <th
                    key={ci}
                    className="border-b border-border px-3 py-2 text-left font-mono text-[11px] font-medium text-muted-foreground"
                  >
                    {renderInline(h, renderCitation, `th${i}-${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {rows.map((row, ri) => (
                <tr key={ri} className="bg-card hover:bg-surface/40">
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-3 py-1.5 font-mono text-[12px] text-foreground">
                      {renderInline(row[ci] ?? "", renderCitation, `td${i}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: { indent: number; content: string }[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const m = lines[i].match(/^(\s*)[-*]\s+(.*)$/);
        if (m) {
          items.push({ indent: Math.min(2, Math.floor(m[1].length / 2)), content: m[2] });
        }
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="space-y-1 pl-4">
          {items.map((item, li) => (
            <li
              key={li}
              className={cn(
                "list-disc text-[14px] leading-relaxed text-foreground",
                item.indent === 1 && "ml-4 list-[circle]",
                item.indent >= 2 && "ml-8 list-[square]",
              )}
            >
              {renderInline(item.content, renderCitation, `li${i}-${li}`)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const m = lines[i].match(/^\s*\d+\.\s+(.*)$/);
        if (m) items.push(m[1]);
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal space-y-1 pl-5">
          {items.map((content, li) => (
            <li key={li} className="text-[14px] leading-relaxed text-foreground">
              {renderInline(content, renderCitation, `oli${i}-${li}`)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(lines[i]) &&
      !/^\s*(#{1,6})\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} className="text-[14px] leading-relaxed text-foreground">
        {renderInline(paraLines.join(" "), renderCitation, `p${i}`)}
      </p>,
    );
  }

  return <div className={cn("space-y-3", className)}>{blocks}</div>;
}
