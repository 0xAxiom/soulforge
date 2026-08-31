import type { ObservationEvent } from "./types.js";

export type CostTrendDimension = "name" | "tool" | "soul_version" | "session_id" | "trace_id";

export interface CostTrendOptions {
  readonly dimension?: CostTrendDimension | undefined;
  readonly now?: Date | string | undefined;
  readonly windowMs?: number | undefined;
  readonly limit?: number | undefined;
  readonly minCurrentCostUsd?: number | undefined;
}

export interface CostTrendBucket {
  readonly key: string;
  readonly dimension: CostTrendDimension;
  readonly current_cost_usd: number;
  readonly previous_cost_usd: number;
  readonly delta_cost_usd: number;
  readonly change_ratio: number | null;
  readonly current_events: number;
  readonly previous_events: number;
  readonly current_success_count: number;
  readonly current_failure_count: number;
}

export interface CostTrendReport {
  readonly dimension: CostTrendDimension;
  readonly window_ms: number;
  readonly current_window_start_at: string;
  readonly previous_window_start_at: string;
  readonly window_end_at: string;
  readonly current_cost_usd: number;
  readonly previous_cost_usd: number;
  readonly delta_cost_usd: number;
  readonly malformed_timestamp_count: number;
  readonly ignored_cost_event_count: number;
  readonly outside_window_count: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly CostTrendBucket[];
}

interface MutableBucket {
  key: string;
  currentCostUsd: number;
  previousCostUsd: number;
  currentEvents: number;
  previousEvents: number;
  currentSuccessCount: number;
  currentFailureCount: number;
}

const DEFAULT_WINDOW_MS = 60 * 60 * 1000;
const UNKNOWN_BY_DIMENSION: Record<CostTrendDimension, string> = {
  name: "unknown-name",
  tool: "unknown-tool",
  soul_version: "unknown-soul-version",
  session_id: "unknown-session",
  trace_id: "unknown-trace"
};

export function buildCostTrendReport(
  events: readonly ObservationEvent[],
  options: CostTrendOptions = {}
): CostTrendReport {
  const dimension = options.dimension ?? "tool";
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const minCurrentCostUsd = options.minCurrentCostUsd ?? 0;
  validateOptions(windowMs, limit, minCurrentCostUsd);

  const nowMs = resolveNow(options.now);
  const previousStartMs = nowMs - (windowMs * 2);
  const currentStartMs = nowMs - windowMs;
  const buckets = new Map<string, MutableBucket>();
  let currentCostUsd = 0;
  let previousCostUsd = 0;
  let malformedTimestampCount = 0;
  let ignoredCostEventCount = 0;
  let outsideWindowCount = 0;

  for (const event of events) {
    if (event.kind !== "cost") continue;
    const cost = event.cost_usd ?? 0;
    if (!Number.isFinite(cost) || cost <= 0) {
      ignoredCostEventCount += 1;
      continue;
    }

    const timestamp = Date.parse(event.at);
    if (!Number.isFinite(timestamp)) {
      malformedTimestampCount += 1;
      continue;
    }
    if (timestamp <= previousStartMs || timestamp > nowMs) {
      outsideWindowCount += 1;
      continue;
    }

    const key = dimensionKey(event, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      currentCostUsd: 0,
      previousCostUsd: 0,
      currentEvents: 0,
      previousEvents: 0,
      currentSuccessCount: 0,
      currentFailureCount: 0
    };

    if (timestamp > currentStartMs) {
      bucket.currentCostUsd += cost;
      bucket.currentEvents += 1;
      currentCostUsd += cost;
      if (event.ok) bucket.currentSuccessCount += 1;
      else bucket.currentFailureCount += 1;
    } else {
      bucket.previousCostUsd += cost;
      bucket.previousEvents += 1;
      previousCostUsd += cost;
    }
    buckets.set(key, bucket);
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension))
    .filter((bucket) => bucket.current_cost_usd >= minCurrentCostUsd)
    .sort((a, b) => {
      const byDelta = b.delta_cost_usd - a.delta_cost_usd;
      if (byDelta !== 0) return byDelta;
      const byCurrent = b.current_cost_usd - a.current_cost_usd;
      if (byCurrent !== 0) return byCurrent;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    window_ms: windowMs,
    current_window_start_at: new Date(currentStartMs).toISOString(),
    previous_window_start_at: new Date(previousStartMs).toISOString(),
    window_end_at: new Date(nowMs).toISOString(),
    current_cost_usd: roundMoney(currentCostUsd),
    previous_cost_usd: roundMoney(previousCostUsd),
    delta_cost_usd: roundMoney(currentCostUsd - previousCostUsd),
    malformed_timestamp_count: malformedTimestampCount,
    ignored_cost_event_count: ignoredCostEventCount,
    outside_window_count: outsideWindowCount,
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    buckets: visible
  };
}

export function formatCostTrendReport(report: CostTrendReport, label = "observability events"): string {
  const lines = [
    `SoulForge Cost Trend — ${label}`,
    `Window: ${formatWindow(report.window_ms)}; dimension=${report.dimension}`,
    `Current: ${report.current_window_start_at} → ${report.window_end_at} $${report.current_cost_usd.toFixed(6)}`,
    `Previous: ${report.previous_window_start_at} → ${report.current_window_start_at} $${report.previous_cost_usd.toFixed(6)}; delta=${formatSignedMoney(report.delta_cost_usd)}`,
    `Skipped: malformed_timestamps=${String(report.malformed_timestamp_count)} ignored_cost_events=${String(report.ignored_cost_event_count)} outside_window=${String(report.outside_window_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No current-window cost buckets found.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    const ratio = bucket.change_ratio === null ? "new" : `${bucket.change_ratio.toFixed(2)}x`;
    lines.push(
      `- ${bucket.key}: current=$${bucket.current_cost_usd.toFixed(6)} previous=$${bucket.previous_cost_usd.toFixed(6)} delta=${formatSignedMoney(bucket.delta_cost_usd)} change=${ratio} events=${String(bucket.current_events)} ok=${String(bucket.current_success_count)} failed=${String(bucket.current_failure_count)}`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }
  return lines.join("\n");
}

function freezeBucket(bucket: MutableBucket, dimension: CostTrendDimension): CostTrendBucket {
  const current = roundMoney(bucket.currentCostUsd);
  const previous = roundMoney(bucket.previousCostUsd);
  return {
    key: bucket.key,
    dimension,
    current_cost_usd: current,
    previous_cost_usd: previous,
    delta_cost_usd: roundMoney(bucket.currentCostUsd - bucket.previousCostUsd),
    change_ratio: bucket.previousCostUsd <= 0 ? null : roundRatio(bucket.currentCostUsd / bucket.previousCostUsd),
    current_events: bucket.currentEvents,
    previous_events: bucket.previousEvents,
    current_success_count: bucket.currentSuccessCount,
    current_failure_count: bucket.currentFailureCount
  };
}

function dimensionKey(event: ObservationEvent, dimension: CostTrendDimension): string {
  const value = event[dimension];
  return typeof value === "string" && value.trim() !== "" ? value : UNKNOWN_BY_DIMENSION[dimension];
}

function resolveNow(value: Date | string | undefined): number {
  if (value === undefined) return Date.now();
  const timestamp = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw new Error("Cost trend now must be a valid Date or ISO timestamp");
  }
  return timestamp;
}

function validateOptions(windowMs: number, limit: number, minCurrentCostUsd: number): void {
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new Error("Cost trend windowMs must be a positive number");
  }
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Cost trend limit must be a positive integer");
  }
  if (!Number.isFinite(minCurrentCostUsd) || minCurrentCostUsd < 0) {
    throw new Error("Cost trend minCurrentCostUsd must be a non-negative number");
  }
}

function roundMoney(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function roundRatio(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatSignedMoney(value: number): string {
  const sign = value >= 0 ? "+" : "-";
  return `${sign}$${Math.abs(value).toFixed(6)}`;
}

function formatWindow(ms: number): string {
  const hours = ms / (60 * 60 * 1000);
  if (Number.isInteger(hours)) return `${String(hours)}h`;
  const minutes = ms / (60 * 1000);
  if (Number.isInteger(minutes)) return `${String(minutes)}m`;
  return `${String(ms)}ms`;
}
