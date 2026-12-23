import { describe, expect, it } from "vitest";

import {
  completeToPatch,
  executionResultsToEvidence,
  formatSqlWithParams,
  progressToTrace,
} from "@/lib/api/adapter";
import { parseSseBlock } from "@/lib/api/sse";

describe("SSE parser", () => {
  it("parses standard SSE event blocks", () => {
    const frame = parseSseBlock('event: progress\ndata: {"node":"dissect","status":"completed"}');
    expect(frame).toEqual({
      event: "progress",
      data: { node: "dissect", status: "completed" },
    });
  });

  it("ignores comment-only or malformed blocks", () => {
    expect(parseSseBlock(": heartbeat")).toBeNull();
    expect(parseSseBlock("event: progress\ndata: {bad")).toBeNull();
  });
});

describe("Backend adapter", () => {
  it("maps progress events to trace entries and phases", () => {
    const mapped = progressToTrace(
      { node: "cache_matcher", status: "matched", fragment_id: "f1", hit_count: 2 },
      1,
    );
    expect(mapped.phase).toBe("memory");
    expect(mapped.event.kind).toBe("cache");
    expect(mapped.event.status).toBe("ok");
    expect(mapped.event.label).toContain("2 hits");
  });

  it("maps SQL execution results to SqlEvidence", () => {
    const ev = executionResultsToEvidence([
      {
        fragment_id: "f1",
        action: "sql_query",
        summary: "Gross profit rows",
        output: {
          sql: "SELECT name, value FROM sub",
          columns: ["name", "value"],
          rows: [{ name: "APPLE INC.", value: 123 }],
        },
      },
    ]);
    expect(ev).toHaveLength(1);
    expect(ev[0].kind).toBe("sql");
    if (ev[0].kind === "sql") {
      expect(ev[0].columns).toEqual(["name", "value"]);
      expect(ev[0].rows).toEqual([["APPLE INC.", 123]]);
    }
  });

  it("maps complete payload into assistant patch", () => {
    const patch = completeToPatch({
      thread_id: "t1",
      status: "completed",
      answer: "Gross income was $100B.",
      citations: [{ label: "10-K FY2023 Q2" }],
      follow_up_suggestions: ["Compare YoY"],
      active_context: {},
      execution_results: [],
      history: [],
    });
    expect(patch.phase).toBe("done");
    expect(patch.text).toBe("Gross income was $100B.");
    expect(patch.followUps).toEqual(["Compare YoY"]);
    expect(patch.citationsVerified).toBe(true);
  });

  it("formats parameterized SQL into readable multiline SQL with values", () => {
    const formatted = formatSqlWithParams(
      "SELECT sub.name, sub.fy FROM sub INNER JOIN num ON sub.adsh = num.adsh WHERE sub.cik = :p_0 AND sub.form = :p_1 LIMIT :__limit",
      { p_0: "0000320193", p_1: "10-K" },
      10,
    );
    expect(formatted).toContain("SELECT\n  sub.name");
    expect(formatted).toContain("WHERE sub.cik = '0000320193'");
    expect(formatted).toContain("AND sub.form = '10-K'");
    expect(formatted).toContain("LIMIT 10");
    expect(formatted).not.toContain(":p_0");
    expect(formatted).not.toContain(":__limit");
  });
});
