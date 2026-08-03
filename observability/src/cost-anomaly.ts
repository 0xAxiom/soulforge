import type { ObservationEvent } from "./types.js";

export type CostAnomalyDimension = "name" | "tool" | "soul_version" | "session_id" | "trace_id";

export interface CostAnomalyOptions {
  readonly dimension?: CostAnomalyDimension | undefined;
  readonly thresholdMultiplier?: number | undefined;
  readonly minCostUsd?: number | undefined;
  readonly limit?: number | undefined;
}

export interface CostAnomalyBucket {
  readonly key: string;
  readonly events: number;
  readonly total_cost_usd: number;
  readonly average_cost_usd: number;
  readonly max_event_cost_usd: number;
  readonly anomaly_score: number;
  readonly threshold_cost_usd: number;
  readonly example_trace_id: string;
  readonly example_event_name: string;
}

export interface CostAnomalyReport {
  readonly dimension: CostAnomalyDimension;
  readonly baseline_average_cost_usd: number;
  readonly threshold_multiplier: number;
  readonly min_cost_usd: number;
  readonly total_cost_events: number;
  readonly total_cost_usd: number;
  readonly anomaly_count: number;
  readonly buckets: readonly CostAnomalyBucket[];
}

interface MutableBucket {
  key: string;
  events: number;
  totalCostUsd: number;
  maxEventCostUsd: number;
  exampleTraceId: string;
  exampleEventName: string;
}

const UNKNOWN_BY_DIMENSION: Record<CostAnomalyDimension, string> = {
  name: "unknown-name",
  tool: "unknown-tool",
  soul_version: "unknown-soul-version",
  session_id: "unknown-session",
  trace_id: "unknown-trace"
};

export function detectCostAnomalies(
  events: readonly ObservationEvent[],
  options: CostAnomalyOptions = {}
): CostAnomalyReport {
  const dimension = options.dimension ?? "tool";
  const thresholdMultiplier = options.thresholdMultiplier ?? 3;
  const minCostUsd = options.minCostUsd ?? 0;
  const limit = options.limit;

  if (!Number.isFinite(thresholdMultiplier) || thresholdMultiplier <= 0) {
    throw new Error("thresholdMultiplier must be a positive number");
  }
  if (!Number.isFinite(minCostUsd) || minCostUsd < 0) {
    throw new Error("minCostUsd must be a non-negative number");
  }
  if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("limit must be a positive integer");
  }

  const buckets = new Map<string, MutableBucket>();
  let totalCostEvents = 0;
  let totalCostUsd = 0;

  for (const event of events) {
    if (event.kind !== "cost") continue;
    const cost = event.cost_usd ?? 0;
    if (!Number.isFinite(cost) || cost <= 0) continue;

    totalCostEvents += 1;
    totalCostUsd += cost;

    const key = dimensionKey(event, dimension);
    const existing = buckets.get(key);
    if (existing === undefined) {
      buckets.set(key, {
        key,
        events: 1,
        totalCostUsd: cost,
        maxEventCostUsd: cost,
        exampleTraceId: event.trace_id || "unknown-trace",
        exampleEventName: event.name || "unknown-name"
      });
      continue;
    }

    existing.events += 1;
    existing.totalCostUsd += cost;
    if (cost > existing.maxEventCostUsd) {
      existing.maxEventCostUsd = cost;
      existing.exampleTraceId = event.trace_id || "unknown-trace";
      existing.exampleEventName = event.name || "unknown-name";
    }
  }

  const baselineAverage = totalCostEvents === 0 ? 0 : roundMoney(totalCostUsd / totalCostEvents);
  const thresholdCost = roundMoney(Math.max(minCostUsd, baselineAverage * thresholdMultiplier));

  const anomalyBuckets = [...buckets.values()]
    .map((bucket): CostAnomalyBucket => {
      const average = bucket.totalCostUsd / bucket.events;
      const score = thresholdCost === 0 ? 0 : bucket.maxEventCostUsd / thresholdCost;
      return {
        key: bucket.key,
        events: bucket.events,
        total_cost_usd: roundMoney(bucket.totalCostUsd),
        average_cost_usd: roundMoney(average),
        max_event_cost_usd: roundMoney(bucket.maxEventCostUsd),
        anomaly_score: roundRatio(score),
        threshold_cost_usd: thresholdCost,
        example_trace_id: bucket.exampleTraceId,
        example_event_name: bucket.exampleEventName
      };
    })
    .filter((bucket) => bucket.max_event_cost_usd >= thresholdCost && bucket.max_event_cost_usd >= minCostUsd)
    .sort((a, b) => {
      if (b.anomaly_score !== a.anomaly_score) return b.anomaly_score - a.anomaly_score;
      if (b.max_event_cost_usd !== a.max_event_cost_usd) return b.max_event_cost_usd - a.max_event_cost_usd;
      return a.key.localeCompare(b.key);
    });

  const limited = limit === undefined ? anomalyBuckets : anomalyBuckets.slice(0, limit);

  return {
    dimension,
    baseline_average_cost_usd: baselineAverage,
    threshold_multiplier: thresholdMultiplier,
    min_cost_usd: minCostUsd,
    total_cost_events: totalCostEvents,
    total_cost_usd: roundMoney(totalCostUsd),
    anomaly_count: anomalyBuckets.length,
    buckets: limited
  };
}

export function formatCostAnomalies(report: CostAnomalyReport, label = "observability events"): string {
  const lines = [
    `SoulForge Cost Anomalies — ${label}`,
    `Dimension: ${report.dimension}`,
    `Events: ${String(report.total_cost_events)} cost events, total=$${report.total_cost_usd.toFixed(6)}`,
    `Baseline: avg=$${report.baseline_average_cost_usd.toFixed(6)}, threshold=$${thresholdText(report)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No cost anomalies found.");
    return lines.join("\n");
  }

  lines.push(`Anomalies: ${String(report.anomaly_count)}${report.buckets.length < report.anomaly_count ? ` (showing ${String(report.buckets.length)})` : ""}`);
  for (const bucket of report.buckets) {
    lines.push(
      `- ${bucket.key}: max=$${bucket.max_event_cost_usd.toFixed(6)} avg=$${bucket.average_cost_usd.toFixed(6)} score=${bucket.anomaly_score.toFixed(2)}x events=${String(bucket.events)} example=${bucket.example_event_name} trace=${bucket.example_trace_id}`
    );
  }
  return lines.join("\n");
}

function dimensionKey(event: ObservationEvent, dimension: CostAnomalyDimension): string {
  const value = event[dimension];
  return typeof value === "string" && value.trim() !== "" ? value : UNKNOWN_BY_DIMENSION[dimension];
}

function thresholdText(report: CostAnomalyReport): string {
  const multiplied = report.baseline_average_cost_usd * report.threshold_multiplier;
  const threshold = Math.max(report.min_cost_usd, multiplied);
  return `${threshold.toFixed(6)} (${report.threshold_multiplier.toFixed(2)}x baseline${report.min_cost_usd > multiplied ? ", min floor" : ""})`;
}

function roundMoney(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function roundRatio(value: number): number {
  return Math.round(value * 100) / 100;
}
