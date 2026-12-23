import {
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Database,
  FileText,
  Globe,
  Loader2,
  Brain,
  Sigma,
  Split,
  UserRound,
  Link2,
  ShieldCheck,
  Zap,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import type { Intent, TraceKind, TraceStatus } from "@/lib/sim/types";

export function Pill({
  tone = "slate",
  children,
  className,
}: {
  tone?: "slate" | "amber" | "hit" | "neg" | "brand";
  children: ReactNode;
  className?: string;
}) {
  const tones = {
    slate: "border-border bg-muted text-muted-foreground",
    amber: "border-warn/40 bg-warn/10 text-warn",
    hit: "border-hit/40 bg-hit/10 text-hit",
    neg: "border-negative/40 bg-negative/10 text-negative",
    brand: "border-brand/50 bg-brand/15 text-foreground",
  } as const;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[10.5px] leading-none",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export const INTENT_LABEL: Record<Intent, string> = {
  STRUCTURED_SQL: "SQL",
  UNSTRUCTURED_RAG: "Footnote RAG",
  COMPUTE_MATH: "Python Math",
  WEB_CATALYST: "Web Catalyst",
};

export function KindIcon({ kind, className }: { kind: TraceKind; className?: string }) {
  const c = cn("size-3.5 shrink-0", className);
  switch (kind) {
    case "decompose":
      return <Split className={c} />;
    case "resolve":
      return <Link2 className={c} />;
    case "memory":
      return <Brain className={c} />;
    case "cache":
      return <Zap className={c} />;
    case "sql":
      return <Database className={c} />;
    case "rag":
      return <FileText className={c} />;
    case "web":
      return <Globe className={c} />;
    case "python":
      return <Sigma className={c} />;
    case "verify":
      return <ShieldCheck className={c} />;
    case "hitl":
      return <UserRound className={c} />;
  }
}

export function StatusIcon({ status }: { status: TraceStatus }) {
  if (status === "running") return <Loader2 className="size-3.5 animate-spin text-brand" />;
  if (status === "warn") return <AlertTriangle className="size-3.5 text-warn" />;
  if (status === "error") return <CircleDot className="size-3.5 text-negative" />;
  return <CheckCircle2 className="size-3.5 text-hit" />;
}

export function Delta({ value }: { value: number }) {
  const pos = value >= 0;
  return (
    <span className={cn("tnum font-mono", pos ? "text-positive" : "text-negative")}>
      {pos ? "+" : ""}
      {(value * 100).toFixed(1)}%
    </span>
  );
}

export function fmtMs(ms: number) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`;
}
