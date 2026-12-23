import { Download, Maximize2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export type ChartType =
  "bar" | "line" | "stacked_bar" | "area" | "composed" | "pie" | "donut" | "scatter" | "waterfall";

export interface ChartSeriesItem {
  key: string;
  label?: string;
  axis?: "left" | "right";
  render_as?: "bar" | "line" | "area" | null;
  unit?: string | null;
}

export interface ChartTableData {
  columns?: string[];
  rows?: (string | number)[][];
}

export interface WaterfallRow {
  label: string;
  base: number;
  delta: number;
  rawValue: number;
  isTotal: boolean;
  isPositive: boolean;
}

const COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

const ALL_CHART_TYPES: ReadonlySet<string> = new Set<ChartType>([
  "bar",
  "line",
  "stacked_bar",
  "area",
  "composed",
  "pie",
  "donut",
  "scatter",
  "waterfall",
]);

const SERIES_MODES: ChartType[] = ["bar", "line", "area", "stacked_bar"];
const PIE_MODES: ChartType[] = ["pie", "donut"];

const MODE_LABELS: Record<ChartType, string> = {
  bar: "Bar",
  line: "Line",
  area: "Area",
  stacked_bar: "Stacked",
  composed: "Composed",
  pie: "Pie",
  donut: "Donut",
  scatter: "Scatter",
  waterfall: "Waterfall",
};

export function normalizeChartType(raw: unknown): ChartType {
  if (typeof raw === "string" && ALL_CHART_TYPES.has(raw)) {
    return raw as ChartType;
  }
  return "bar";
}

export function getCompatibleModes(initial: ChartType): ChartType[] {
  if (SERIES_MODES.includes(initial)) return SERIES_MODES;
  if (PIE_MODES.includes(initial)) return PIE_MODES;
  return [initial];
}

export function buildWaterfallData(
  rows: Array<Record<string, unknown>>,
  xKey: string,
  valueKey = "value",
): WaterfallRow[] {
  let running = 0;
  return rows.map((row) => {
    const label = String(row[xKey] ?? row.label ?? row.name ?? "");
    const raw = Number(row[valueKey] ?? row.value ?? 0);
    const val = Number.isFinite(raw) ? raw : 0;
    const isTotal = Boolean(row.is_total);

    if (isTotal) {
      running = val;
      return {
        label,
        base: val >= 0 ? 0 : val,
        delta: Math.abs(val),
        rawValue: val,
        isTotal: true,
        isPositive: val >= 0,
      };
    }

    const start = running;
    const end = running + val;
    running = end;
    return {
      label,
      base: Math.min(start, end),
      delta: Math.abs(val),
      rawValue: val,
      isTotal: false,
      isPositive: val >= 0,
    };
  });
}

function escCsv(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function chartToCsv(
  data: Array<Record<string, unknown>>,
  xKey: string,
  series: ChartSeriesItem[],
  table?: ChartTableData,
): string {
  if (table?.columns && table.columns.length > 0 && table.rows && table.rows.length > 0) {
    return [table.columns, ...table.rows].map((r) => r.map(escCsv).join(",")).join("\n");
  }
  const cols = [xKey, ...series.map((s) => s.key)];
  const header = [xKey, ...series.map((s) => s.label || s.key)];
  const body = data.map((row) => cols.map((c) => row[c]));
  return [header, ...body].map((r) => r.map(escCsv).join(",")).join("\n");
}

function formatAxisTick(value: number, unit: string): string {
  const num = value.toLocaleString();
  if (unit.startsWith("$")) return `$${num}${unit.slice(1)}`;
  return `${num}${unit}`;
}

function fmtWithUnit(value: number, unit: string): string {
  const num = Number.isFinite(value)
    ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
    : String(value);
  if (!unit) return num;
  if (unit.startsWith("$")) return `$${num}${unit.slice(1)}`;
  return `${num} ${unit}`;
}

const TOOLTIP_STYLE = {
  background: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  fontSize: 12,
  fontFamily: "var(--font-mono)",
};

const TICK_STYLE = {
  fill: "var(--muted-foreground)",
  fontSize: 11,
  fontFamily: "var(--font-mono)",
};

export function LiveChart({ payload }: { payload: Record<string, unknown> }) {
  const title = typeof payload.title === "string" ? payload.title : "";
  const initialType = normalizeChartType(payload.chart_type);
  const compatibleModes = getCompatibleModes(initialType);
  const [mode, setMode] = useState<ChartType>(initialType);
  const [viewTab, setViewTab] = useState<"chart" | "table">("chart");
  const [expanded, setExpanded] = useState(false);

  const xKey = typeof payload.x_key === "string" && payload.x_key ? payload.x_key : "period";
  const yKey = typeof payload.y_key === "string" && payload.y_key ? payload.y_key : undefined;
  const xLabel = typeof payload.x_label === "string" ? payload.x_label : "";
  const yLabel = typeof payload.y_label === "string" ? payload.y_label : "";
  const unit = typeof payload.unit === "string" ? payload.unit : "";
  const rightUnit =
    typeof payload.right_unit === "string" && payload.right_unit
      ? payload.right_unit
      : (() => {
          const sList = Array.isArray(payload.series) ? (payload.series as ChartSeriesItem[]) : [];
          return sList.find((s) => s.axis === "right" && s.unit)?.unit ?? "";
        })();

  const series = useMemo(
    () =>
      Array.isArray(payload.series)
        ? (payload.series as ChartSeriesItem[]).filter((s) => s && s.key)
        : [],
    [payload.series],
  );
  const data = useMemo(
    () => (Array.isArray(payload.data) ? (payload.data as Array<Record<string, unknown>>) : []),
    [payload.data],
  );
  const table = payload.table as ChartTableData | undefined;
  const hasTable = Boolean(table?.columns?.length && table?.rows?.length);

  const waterfallRows = useMemo(() => {
    if (mode !== "waterfall") return [];
    const valKey = series[0]?.key || "value";
    return buildWaterfallData(data, xKey, valKey);
  }, [data, mode, series, xKey]);

  const canRender =
    data.length > 0 && (mode === "waterfall" || mode === "scatter" ? true : series.length > 0);
  if (!canRender) return null;

  const handleDownloadCsv = () => {
    const csv = chartToCsv(data, xKey, series, table);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url;
    const slug = (title || "chart")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    a.download = `${slug || "chart"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderChartBody = (heightClass: string) => {
    const commonAxes = [
      <CartesianGrid key="grid" stroke="var(--border)" strokeDasharray="2 4" vertical={false} />,
      <XAxis key="x" dataKey={xKey} tick={TICK_STYLE} axisLine={false} tickLine={false} />,
      <YAxis
        key="y"
        width={68}
        tickFormatter={(v: number) => formatAxisTick(v, unit)}
        tick={TICK_STYLE}
        axisLine={false}
        tickLine={false}
      />,
      <RTooltip
        key="tooltip"
        formatter={(v: number) => fmtWithUnit(v, unit)}
        contentStyle={TOOLTIP_STYLE}
        labelStyle={{ color: "var(--foreground)" }}
        cursor={{ fill: "var(--accent)" }}
      />,
      <Legend key="legend" wrapperStyle={{ fontSize: 11, fontFamily: "var(--font-mono)" }} />,
    ];

    if (mode === "pie" || mode === "donut") {
      const valueKey = series[0]?.key || "value";
      const pieData = data.map((row) => ({
        name: String(row[xKey] ?? row.name ?? ""),
        value: Math.max(0, Number(row[valueKey] ?? row.value ?? 0)),
      }));
      return (
        <div className={heightClass}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={pieData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                outerRadius="78%"
                innerRadius={mode === "donut" ? "48%" : 0}
                isAnimationActive={false}
                label={({ name, percent }) => `${name} ${(percent * 100).toFixed(1)}%`}
                labelLine={false}
              >
                {pieData.map((_, i) => (
                  <Cell key={i} fill={COLORS[i % COLORS.length]} />
                ))}
              </Pie>
              <RTooltip
                formatter={(v: number) => fmtWithUnit(v, unit)}
                contentStyle={TOOLTIP_STYLE}
                labelStyle={{ color: "var(--foreground)" }}
              />
              <Legend wrapperStyle={{ fontSize: 11, fontFamily: "var(--font-mono)" }} />
            </PieChart>
          </ResponsiveContainer>
        </div>
      );
    }

    if (mode === "scatter") {
      const resolvedY = yKey || series[0]?.key || "y";
      return (
        <div className={heightClass}>
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart>
              <CartesianGrid stroke="var(--border)" strokeDasharray="2 4" />
              <XAxis
                type="number"
                dataKey={xKey}
                name={xLabel || xKey}
                tick={TICK_STYLE}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                type="number"
                dataKey={resolvedY}
                name={yLabel || resolvedY}
                width={68}
                tick={TICK_STYLE}
                axisLine={false}
                tickLine={false}
              />
              <ZAxis range={[60, 160]} />
              <RTooltip
                cursor={{ strokeDasharray: "3 3" }}
                contentStyle={TOOLTIP_STYLE}
                labelStyle={{ color: "var(--foreground)" }}
              />
              <Legend wrapperStyle={{ fontSize: 11, fontFamily: "var(--font-mono)" }} />
              <Scatter
                name={title || `${yLabel || resolvedY} vs ${xLabel || xKey}`}
                data={data}
                fill={COLORS[0]}
                isAnimationActive={false}
              />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      );
    }

    if (mode === "waterfall") {
      return (
        <div className={heightClass}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={waterfallRows}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="2 4" vertical={false} />
              <XAxis dataKey="label" tick={TICK_STYLE} axisLine={false} tickLine={false} />
              <YAxis
                width={68}
                tickFormatter={(v: number) => formatAxisTick(v, unit)}
                tick={TICK_STYLE}
                axisLine={false}
                tickLine={false}
              />
              <RTooltip
                contentStyle={TOOLTIP_STYLE}
                labelStyle={{ color: "var(--foreground)" }}
                formatter={(_v: number, name: string, item: { payload?: WaterfallRow }) => {
                  if (name === "base") return [null, null];
                  const raw = item.payload?.rawValue ?? 0;
                  const prefix = item.payload?.isTotal ? "" : raw >= 0 ? "+" : "";
                  return [
                    `${prefix}${fmtWithUnit(raw, unit)}`,
                    item.payload?.isTotal ? "Total" : "Change",
                  ];
                }}
              />
              <Bar dataKey="base" stackId="wf" fill="transparent" isAnimationActive={false} />
              <Bar dataKey="delta" stackId="wf" radius={[2, 2, 0, 0]} isAnimationActive={false}>
                {waterfallRows.map((entry, idx) => (
                  <Cell
                    key={idx}
                    fill={
                      entry.isTotal
                        ? COLORS[0]
                        : entry.isPositive
                          ? "var(--positive)"
                          : "var(--negative)"
                    }
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      );
    }

    if (mode === "composed") {
      const hasRight = series.some((s) => s.axis === "right");
      return (
        <div className={heightClass}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="2 4" vertical={false} />
              <XAxis dataKey={xKey} tick={TICK_STYLE} axisLine={false} tickLine={false} />
              <YAxis
                yAxisId="left"
                width={68}
                tickFormatter={(v: number) => formatAxisTick(v, unit)}
                tick={TICK_STYLE}
                axisLine={false}
                tickLine={false}
              />
              {hasRight && (
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  width={56}
                  tickFormatter={(v: number) => formatAxisTick(v, rightUnit)}
                  tick={TICK_STYLE}
                  axisLine={false}
                  tickLine={false}
                />
              )}
              <RTooltip
                formatter={(v: number, name: string) => {
                  const sDef = series.find((s) => (s.label || s.key) === name || s.key === name);
                  const u = sDef?.unit || (sDef?.axis === "right" ? rightUnit : unit);
                  return fmtWithUnit(v, u);
                }}
                contentStyle={TOOLTIP_STYLE}
                labelStyle={{ color: "var(--foreground)" }}
                cursor={{ fill: "var(--accent)" }}
              />
              <Legend wrapperStyle={{ fontSize: 11, fontFamily: "var(--font-mono)" }} />
              {series.map((s, i) => {
                const axisId = s.axis === "right" && hasRight ? "right" : "left";
                const renderAs = s.render_as ?? (axisId === "right" ? "line" : "bar");
                const color = COLORS[i % COLORS.length];
                if (renderAs === "area") {
                  return (
                    <Area
                      key={s.key}
                      yAxisId={axisId}
                      type="monotone"
                      dataKey={s.key}
                      name={s.label || s.key}
                      stroke={color}
                      fill={color}
                      fillOpacity={0.2}
                      isAnimationActive={false}
                    />
                  );
                }
                if (renderAs === "line") {
                  return (
                    <Line
                      key={s.key}
                      yAxisId={axisId}
                      dataKey={s.key}
                      name={s.label || s.key}
                      stroke={color}
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  );
                }
                return (
                  <Bar
                    key={s.key}
                    yAxisId={axisId}
                    dataKey={s.key}
                    name={s.label || s.key}
                    fill={color}
                    radius={[3, 3, 0, 0]}
                    isAnimationActive={false}
                  />
                );
              })}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      );
    }

    if (mode === "area") {
      return (
        <div className={heightClass}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data}>
              {commonAxes}
              {series.map((s, i) => (
                <Area
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label || s.key}
                  stroke={COLORS[i % COLORS.length]}
                  fill={COLORS[i % COLORS.length]}
                  fillOpacity={0.2}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      );
    }

    if (mode === "line") {
      return (
        <div className={heightClass}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data}>
              {commonAxes}
              {series.map((s, i) => (
                <Line
                  key={s.key}
                  dataKey={s.key}
                  name={s.label || s.key}
                  stroke={COLORS[i % COLORS.length]}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      );
    }

    const stacked = mode === "stacked_bar";
    return (
      <div className={heightClass}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data}>
            {commonAxes}
            {series.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label || s.key}
                stackId={stacked ? "stack" : undefined}
                fill={COLORS[i % COLORS.length]}
                radius={stacked ? 0 : [3, 3, 0, 0]}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  };

  const renderControls = (showExpand: boolean) => (
    <div className="flex items-center gap-1.5">
      {hasTable && (
        <div className="flex gap-0.5 rounded-md bg-surface p-0.5">
          {(["chart", "table"] as const).map((tab) => (
            <Button
              variant="plain"
              size="plain"
              key={tab}
              onClick={() => setViewTab(tab)}
              className={cn(
                "rounded px-1.5 py-0.5 font-mono text-[10.5px] capitalize",
                viewTab === tab
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {tab}
            </Button>
          ))}
        </div>
      )}
      {viewTab === "chart" && compatibleModes.length > 1 && (
        <div className="flex gap-0.5 rounded-md bg-surface p-0.5">
          {compatibleModes.map((k) => (
            <Button
              variant="plain"
              size="plain"
              key={k}
              onClick={() => setMode(k)}
              className={cn(
                "rounded px-1.5 py-0.5 font-mono text-[10.5px]",
                mode === k
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {MODE_LABELS[k]}
            </Button>
          ))}
        </div>
      )}
      <Button
        variant="ghost"
        size="icon"
        className="size-6"
        onClick={handleDownloadCsv}
        aria-label="Download chart CSV"
        title="Download CSV"
      >
        <Download className="size-3.5" />
      </Button>
      {showExpand && (
        <Button
          variant="ghost"
          size="icon"
          className="size-6"
          onClick={() => setExpanded(true)}
          aria-label="Expand chart"
          title="Expand chart"
        >
          <Maximize2 className="size-3.5" />
        </Button>
      )}
    </div>
  );

  const renderContent = (heightClass: string) =>
    viewTab === "table" && hasTable ? renderTable() : renderChartBody(heightClass);

  const renderTable = () =>
    hasTable && table?.columns && table.rows ? (
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="tnum w-full border-collapse font-mono text-[11.5px]">
          <thead className="bg-surface">
            <tr>
              {table.columns.map((c) => (
                <th
                  key={c}
                  className="border-b border-border px-2.5 py-1.5 text-left font-medium text-muted-foreground"
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {table.rows.map((r, ri) => (
              <tr key={ri}>
                {r.map((cell, ci) => (
                  <td key={ci} className="px-2.5 py-1 text-foreground">
                    {typeof cell === "number" ? cell.toLocaleString() : cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : null;

  return (
    <div className="space-y-3 border-t border-border/60 px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[12px] font-medium text-foreground">
          {title || "Visualization"}
        </span>
        {renderControls(true)}
      </div>

      {renderContent("h-56")}

      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="max-w-4xl">
          <DialogHeader className="flex flex-row items-center justify-between gap-4 pr-6">
            <DialogTitle className="text-sm font-semibold">{title || "Visualization"}</DialogTitle>
            {renderControls(false)}
          </DialogHeader>
          <div className="space-y-4">{renderContent("h-[440px]")}</div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
