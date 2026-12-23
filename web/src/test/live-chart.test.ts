import { describe, expect, it } from "vitest";

import {
  buildWaterfallData,
  chartToCsv,
  getCompatibleModes,
  normalizeChartType,
} from "@/components/workspace/LiveChart";

describe("LiveChart helpers", () => {
  it("normalizes unknown chart types to bar", () => {
    expect(normalizeChartType("composed")).toBe("composed");
    expect(normalizeChartType("waterfall")).toBe("waterfall");
    expect(normalizeChartType("unknown")).toBe("bar");
  });

  it("returns compatible mode groups", () => {
    expect(getCompatibleModes("bar")).toEqual(["bar", "line", "area", "stacked_bar"]);
    expect(getCompatibleModes("area")).toEqual(["bar", "line", "area", "stacked_bar"]);
    expect(getCompatibleModes("pie")).toEqual(["pie", "donut"]);
    expect(getCompatibleModes("waterfall")).toEqual(["waterfall"]);
    expect(getCompatibleModes("composed")).toEqual(["composed"]);
  });

  it("builds waterfall segments accurately with totals and negatives", () => {
    const rows = buildWaterfallData(
      [
        { period: "FY23 Rev", value: 100, is_total: true },
        { period: "Services", value: 25 },
        { period: "iPhone", value: -10 },
        { period: "FY24 Rev", value: 115, is_total: true },
      ],
      "period",
      "value",
    );
    expect(rows).toEqual([
      { label: "FY23 Rev", base: 0, delta: 100, rawValue: 100, isTotal: true, isPositive: true },
      { label: "Services", base: 100, delta: 25, rawValue: 25, isTotal: false, isPositive: true },
      { label: "iPhone", base: 115, delta: 10, rawValue: -10, isTotal: false, isPositive: false },
      { label: "FY24 Rev", base: 0, delta: 115, rawValue: 115, isTotal: true, isPositive: true },
    ]);
  });

  it("exports CSV with escaping and prefers table when provided", () => {
    const csv = chartToCsv([{ period: "FY23", rev: 100 }], "period", [
      { key: "rev", label: "Revenue, ($B)" },
    ]);
    expect(csv).toBe('period,"Revenue, ($B)"\nFY23,100');

    const tableCsv = chartToCsv([], "period", [], { columns: ["A", "B"], rows: [['x"y', 42]] });
    expect(tableCsv).toBe('A,B\n"x""y",42');
  });
});
