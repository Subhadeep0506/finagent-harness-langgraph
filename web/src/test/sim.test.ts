import { describe, expect, it } from "vitest";

import {
  analyzePrompt,
  applyEvent,
  buildScenario,
  computeWaves,
  emptyAssistant,
  resolveCache,
  scriptEvents,
} from "@/lib/sim/engine";

const plan = analyzePrompt("Compare long-term debt for KEY, CFG and ZION in 2025Q3", {
  entities: [],
  periods: [],
});
const spec = buildScenario({ ...plan, period: plan.period ?? "2025Q3" }, { memory: [] });

describe("semantic cache", () => {
  it("hits only fragments whose key is cached", () => {
    const first = spec.fragments[0];
    if (!first) throw new Error("Expected SQL fragment");
    const keys = [first.cacheKey];
    expect(resolveCache(spec.fragments, keys, false)).toEqual({
      f1: "hit",
      f2: "miss",
      f3: "miss",
    });
  });
  it("Force Refresh turns every fragment into a miss", () => {
    const keys = spec.fragments.map((f) => f.cacheKey);
    expect(Object.values(resolveCache(spec.fragments, keys, true))).toEqual([
      "miss",
      "miss",
      "miss",
    ]);
  });
});

describe("cache filter isolation", () => {
  it("does not reuse cached rows for a different filing type", () => {
    const changed = buildScenario({ ...plan, period: "2025Q3", filing: "10-K" }, { memory: [] });
    expect(
      Object.values(
        resolveCache(
          changed.fragments,
          spec.fragments.map((f) => f.cacheKey),
          false,
        ),
      ),
    ).toEqual(["miss", "miss", "miss"]);
  });
  it("does not reuse results after definitions change", () => {
    const changed = buildScenario(
      { ...plan, period: "2025Q3" },
      { memory: ["Net Debt = Debt − Cash"] },
    );
    expect(
      Object.values(
        resolveCache(
          changed.fragments,
          spec.fragments.map((f) => f.cacheKey),
          false,
        ),
      ),
    ).toEqual(["miss", "miss", "miss"]);
  });
});

describe("DAG waves", () => {
  it("runs footnotes and math in parallel between entity filter and answer", () => {
    expect(computeWaves(spec.dagNodes).map((w) => w.map((n) => n.id))).toEqual([
      ["n1"],
      ["n2", "n3"],
      ["n4"],
    ]);
  });
});

describe("citations", () => {
  it("stay locked while tokens stream and unlock after verification", () => {
    let m = emptyAssistant("a");
    let lockedWhileStreaming = true;
    for (const { ev } of scriptEvents(spec, resolveCache(spec.fragments, [], false))) {
      m = applyEvent(m, ev);
      if (ev.type === "token" && m.citationsVerified) lockedWhileStreaming = false;
    }
    expect(lockedWhileStreaming).toBe(true);
    expect(m.citationsVerified).toBe(true);
    expect(m.phase).toBe("done");
  });
});

describe("prompt analysis", () => {
  it("resolves pronouns to companies in short-term memory", () => {
    const p = analyzePrompt("Now check their cash runway", {
      entities: plan.entities,
      periods: ["2025Q3"],
    });
    expect(p.entities.map((e) => e.ticker)).toEqual(["KEY", "CFG", "ZION"]);
    expect(p.pronoun).toBe("their");
    expect(p.period).toBe("2025Q3");
  });
  it("leaves the period empty when none is given, so the analyst is asked", () => {
    expect(
      analyzePrompt("Compare gross margin for AAPL and MSFT", { entities: [], periods: [] }).period,
    ).toBeNull();
  });
});
