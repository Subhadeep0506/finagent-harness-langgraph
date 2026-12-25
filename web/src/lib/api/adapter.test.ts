import { describe, expect, it } from "vitest";

import {
  executionResultsToEvidence,
  normalizeCitationLabels,
  resolveEvidenceForCitation,
} from "./adapter";

describe("citation metadata and evidence routing", () => {
  it("preserves structured citation fields", () => {
    const out = normalizeCitationLabels([
      {
        id: 2,
        fragment_id: "f2",
        source: "sec_edgar",
        adsh: "0000950170-25-100235",
        tag: "Revenues",
        snippet: "MSFT FY2025 Revenue",
      },
      {
        id: 3,
        fragment_id: "f3",
        source: "web",
        title: "Microsoft AI capex 2026",
        url: "https://example.com/msft-capex",
      },
    ]);

    expect(out[0]).toMatchObject({
      id: 2,
      fragmentId: "f2",
      source: "sec_edgar",
      adsh: "0000950170-25-100235",
      tag: "Revenues",
      snippet: "MSFT FY2025 Revenue",
    });
    expect(out[1]).toMatchObject({
      id: 3,
      fragmentId: "f3",
      source: "web",
      url: "https://example.com/msft-capex",
    });
  });

  it("routes SQL, web, and Python citations to the right EvidenceDrawer tab", () => {
    const evidence = executionResultsToEvidence([
      { fragment_id: "f2", action: "sql_query", summary: "SQL rows", output: { rows: [] } },
      { fragment_id: "f3", action: "web_search", summary: "Web results", output: { results: [] } },
      {
        fragment_id: "f4",
        action: "python_math",
        summary: "Computed margins",
        output: { code: "print(1)", stdout: "1" },
      },
    ]);

    expect(
      resolveEvidenceForCitation(
        { id: 2, fragmentId: "f2", source: "sec_edgar", label: "SEC EDGAR" },
        2,
        evidence,
      ),
    ).toEqual({ evidenceId: "sql-f2", tab: "sql" });

    expect(
      resolveEvidenceForCitation(
        { id: 3, fragmentId: "f3", source: "web", label: "AI Capex News" },
        3,
        evidence,
      ),
    ).toEqual({ evidenceId: "web-f3", tab: "text" });

    expect(
      resolveEvidenceForCitation(
        { id: 4, fragmentId: "f4", source: "daytona_sandbox", label: "Python audit" },
        4,
        evidence,
      ),
    ).toEqual({ evidenceId: "py-f4", tab: "python" });
  });

  it("creates unique evidence IDs when multiple tasks share one fragment_id", () => {
    const evidence = executionResultsToEvidence([
      { fragment_id: "f1", action: "sql_query", summary: "First SQL", output: { rows: [] } },
      { fragment_id: "f1", action: "sql_query", summary: "Second SQL", output: { rows: [] } },
    ]);
    expect(evidence.map((e) => e.id)).toEqual(["sql-f1", "sql-f1-1"]);
  });
});
