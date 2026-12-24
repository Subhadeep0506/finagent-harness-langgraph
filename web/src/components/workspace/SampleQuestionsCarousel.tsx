import { ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { useRef } from "react";

import { cn } from "@/lib/utils";

interface SampleQuestion {
  tag: string;
  query: string;
}

const SAMPLE_QUESTIONS: SampleQuestion[] = [
  {
    tag: "SQL + Ontology",
    query:
      "@APPLE INC. @FY2024 @10-K What was Apple's total revenue, gross income, and diluted EPS?",
  },
  {
    tag: "SQL + Python",
    query:
      "@MSFT @FY2023 @FY2024 @FY2025 Compare Microsoft's annual revenue and gross profit across FY2023–FY2025, and compute gross margin for each year.",
  },
  {
    tag: "Peer Compare",
    query:
      "@AMZN @GOOGL @FY2025 @10-K Compare Amazon and Alphabet on total revenue, operating income, and net income.",
  },
  {
    tag: "Full Stack",
    query:
      "@NVDA @FY2025 @FY2026 Pull NVIDIA's latest revenue and net income from our SEC database, search the web for any earnings releases or guidance announced after September 2026, and compute the % difference.",
  },
  {
    tag: "Web + Math",
    query:
      "Search for the latest Federal Reserve federal funds rate and the current 10-year US Treasury yield, then compute the spread in basis points.",
  },
  {
    tag: "Derived Metrics",
    query:
      "@JPM @FY2025 @10-K What was JPMorgan Chase's total debt, cash, and stockholders' equity? Also compute Debt-to-Equity and Net Debt.",
  },
  {
    tag: "Sector Screen",
    query:
      "Find 5 biotech or pharmaceutical companies in our SEC database using SIC codes and show their latest filed revenue and net income.",
  },
  {
    tag: "Freshness",
    query:
      "What is Meta's latest 2026 earnings news and how does Q4 2026 revenue compare to their last filing in our database?",
  },
  {
    tag: "Memory",
    query:
      'Remember: whenever I ask for "liquidity", always include both cash and cash equivalents and marketable securities, and always report dollar values in billions ($B).',
  },
  {
    tag: "Cache Test",
    query: "@MSFT @FY2024 @10-K What was Microsoft's total revenue and net income?",
  },
  {
    tag: "HITL Gate",
    query: "Show me their debt and tell me if it's risky.",
  },
  {
    tag: "Waterfall Chart",
    query:
      "@AAPL @FY2025 @10-K Break down Apple's revenue, cost of revenue, operating expenses, and net income and show a waterfall bridge from revenue to net income.",
  },
  {
    tag: "Multi-Ticker",
    query: "@NVDA @FY2025 @10-K What was NVIDIA's total revenue and R&D expense?",
  },
  {
    tag: "Stress Test",
    query:
      "Remember to express all margins in percentages with 2 decimals. Pull @MSFT and @GOOGL FY2024 and FY2025 revenue, operating income, and net income from SEC EDGAR; search the web for any major AI capex or restructuring announcements in 2026; and run Python to compute YoY revenue growth, operating margin, and margin delta in bps for both.",
  },
];

export function SampleQuestionsCarousel({
  onSelect,
  className,
}: {
  onSelect: (query: string) => void;
  className?: string;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  const scrollBy = (delta: number) => {
    scrollerRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  return (
    <div className={cn("relative flex items-center gap-1.5", className)}>
      <button
        type="button"
        onClick={() => scrollBy(-320)}
        aria-label="Scroll sample questions left"
        className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full border border-border/70 bg-card/75 text-muted-foreground backdrop-blur-md transition-colors hover:border-ring hover:text-foreground"
      >
        <ChevronLeft className="size-3.5" />
      </button>

      <div className="relative min-w-0 flex-1">
        <div
          ref={scrollerRef}
          className="flex gap-2 overflow-x-auto scroll-smooth px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {SAMPLE_QUESTIONS.map((item, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => onSelect(item.query)}
              className="group flex w-[235px] shrink-0 cursor-pointer flex-col gap-1 rounded-xl border border-border/80 bg-card/80 px-3 py-2 text-left shadow-md backdrop-blur-xl transition-colors hover:border-brand/50 hover:bg-card/95"
              title={item.query}
            >
              <span className="inline-flex items-center gap-1 font-mono text-[9.5px] font-medium uppercase tracking-wider text-brand">
                <Sparkles className="size-2.5 shrink-0" />
                {item.tag}
              </span>
              <span className="line-clamp-2 text-[11.5px] leading-snug text-muted-foreground transition-colors group-hover:text-foreground">
                {item.query}
              </span>
            </button>
          ))}
        </div>
        <div className="pointer-events-none absolute inset-y-0 left-0 w-5 bg-gradient-to-r from-canvas/80 to-transparent" />
        <div className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-canvas/80 to-transparent" />
      </div>

      <button
        type="button"
        onClick={() => scrollBy(320)}
        aria-label="Scroll sample questions right"
        className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full border border-border/70 bg-card/75 text-muted-foreground backdrop-blur-md transition-colors hover:border-ring hover:text-foreground"
      >
        <ChevronRight className="size-3.5" />
      </button>
    </div>
  );
}
