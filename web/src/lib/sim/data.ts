import type { Company } from "./types";

// Illustrative demo directory. CIKs are real SEC identifiers; all figures generated from them are fake.
export const COMPANIES: Company[] = [
  { ticker: "KEY", name: "KeyCorp", cik: "0000091576", sector: "Regional Banks" },
  { ticker: "CFG", name: "Citizens Financial Group", cik: "0000759944", sector: "Regional Banks" },
  { ticker: "ZION", name: "Zions Bancorporation", cik: "0000109380", sector: "Regional Banks" },
  { ticker: "SNOW", name: "Snowflake Inc.", cik: "0001640147", sector: "Software" },
  { ticker: "DDOG", name: "Datadog, Inc.", cik: "0001561550", sector: "Software" },
  { ticker: "PATH", name: "UiPath Inc.", cik: "0001734722", sector: "Software" },
  { ticker: "CRWD", name: "CrowdStrike Holdings", cik: "0001535527", sector: "Software" },
  { ticker: "AAPL", name: "Apple Inc.", cik: "0000320193", sector: "Technology" },
  { ticker: "MSFT", name: "Microsoft Corporation", cik: "0000789019", sector: "Technology" },
  { ticker: "NVDA", name: "NVIDIA Corporation", cik: "0001045810", sector: "Technology" },
];

export const COMPANY_GROUPS: { label: string; tickers: string[]; keywords: RegExp }[] = [
  {
    label: "Regional banks (KEY, CFG, ZION)",
    tickers: ["KEY", "CFG", "ZION"],
    keywords: /regional bank|banks/i,
  },
  {
    label: "SaaS (SNOW, DDOG, PATH)",
    tickers: ["SNOW", "DDOG", "PATH"],
    keywords: /saas|software/i,
  },
  {
    label: "Mega-cap tech (AAPL, MSFT, NVDA)",
    tickers: ["AAPL", "MSFT", "NVDA"],
    keywords: /mega.?cap|big tech/i,
  },
];

export const PERIOD_OPTIONS = ["2025Q3", "2025Q2", "FY2024", "FY2023"];

export function companyByTicker(t: string): Company | undefined {
  return COMPANIES.find((c) => c.ticker === t.toUpperCase());
}

/** Deterministic 0..1 hash so demo numbers are stable across renders and SSR. */
export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}
