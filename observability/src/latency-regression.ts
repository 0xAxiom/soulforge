import type { ObservationEvent } from "./types.js";

export type LatencyRegressionDimension = "name" | "tool" | "soul_version" | "session_id" | "trace_id";

export interface LatencyRegressionOptions {
  readonly dimension?: LatencyRegressionDimension | undefined;
  readonly now?: Date | string | undefined;
  readonly recentWindowMs?: number | undefined;
  readonly baselineWindowMs?: number | undefined;
  readonly minSamples?: number | undefined;
  readonly thresholdRatio?: number | undefined;
  readonly minDeltaMs?: number | undefined;
  readonly limit?: number | undefined;
}

export interface LatencyRegressionBucket {
  readonly key: string;
  readonly dimension: LatencyRegressionDimension;
  readonly recent_count: number;
  readonly baseline_count: number;
  readonly recent_p95_ms: number;
  readonly baseline_p95_ms: number;
  readonly delta_ms: number;
  readonly ratio: number;
  readonly status: "regressed";
}

export interface LatencyRegressionReport {
  readonly dimension: LatencyRegressionDimension;
  readonly recent_window_ms: number;
  readonly baseline_window_ms: number;
  readonly min_samples: number;
  readonly threshold_ratio: number;
  readonly min_delta_ms: number;
  readonly recent_event_count: number;
  readonly baseline_event_count: number;
  readonly malformed_timestamp_count: number;
  readonly skipped_latency_event_count: number;
  readonly candidate_bucket_count: number;
  readonly regression_count: number;
  readonly omitted_regression_count: number;
  readonly buckets: readonly LatencyRegressionBucket[];
}

interface MutableBucket {
  readonly key: string;
  readonly recent: number[];
  readonly baseline: number[];
}

const DEFAULT_RECENT_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_BASELINE_WINDOW_MS = 6 * 60 * 60 * 1000;
const DEFAULT_MIN_SAMPLES = 2;
const DEFAULT_THRESHOLD_RATIO = 1.5;
const DEFAULT_MIN_DELTA_MS = 100;

export function detectLatencyRegressions(
  events: readonly ObservationEvent[],
  options: LatencyRegressionOptions = {}
): LatencyRegressionReport {
  const dimension = options.dimension ?? "tool";
  const recentWindowMs = options.recentWindowMs ?? DEFAULT_RECENT_WINDOW_MS;
  const baselineWindowMs = options.baselineWindowMs ?? DEFAULT_BASELINE_WINDOW_MS;
  const minSamples = options.minSamples ?? DEFAULT_MIN_SAMPLES;
  const thresholdRatio = options.thresholdRatio ?? DEFAULT_THRESHOLD_RATIO;
  const minDeltaMs = options.minDeltaMs ?? DEFAULT_MIN_DELTA_MS;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const nowMs = resolveNow(options.now);
  validateOptions(recentWindowMs, baselineWindowMs, minSamples, thresholdRatio, minDeltaMs, limit);

  const recentStartMs = nowMs - recentWindowMs;
  const baselineStartMs = recentStartMs - baselineWindowMs;
  const buckets = new Map<string, MutableBucket>();
  let recentEventCount = 0;
  let baselineEventCount = 0;
  let malformedTimestampCount = 0;
  let skippedLatencyEventCount = 0;

  for (const event of events) {
    if (typeof event.duration_ms !== "number" || !Number.isFinite(event.duration_ms) || event.duration_ms < 0) {
      continue;
    }

    const timestamp = Date.parse(event.at);
    if (!Number.isFinite(timestamp)) {
      malformedTimestampCount += 1;
      continue;
    }

    if (timestamp <= baselineStartMs || timestamp > nowMs) {
      skippedLatencyEventCount += 1;
      continue;
    }

    const key = dimensionKey(event, dimension);
    const bucket = buckets.get(key) ?? { key, recent: [], baseline: [] };

    if (timestamp > recentStartMs) {
      bucket.recent.push(event.duration_ms);
      recentEventCount += 1;
    } else {
      bucket.baseline.push(event.duration_ms);
      baselineEventCount += 1;
    }

    buckets.set(key, bucket);
  }

  const regressions = [...buckets.values()]
    .filter((bucket) => bucket.recent.length >= minSamples && bucket.baseline.length >= minSamples)
    .map((bucket) => freezeBucket(bucket, dimension))
    .filter((bucket) => bucket.ratio >= thresholdRatio && bucket.delta_ms >= minDeltaMs)
    .sort((a, b) => {
      const byRatio = b.ratio - a.ratio;
      if (byRatio !== 0) return byRatio;
      const byDelta = b.delta_ms - a.delta_ms;
      if (byDelta !== 0) return byDelta;
      return a.key.localeCompare(b.key);
    });
  const visible = regressions.slice(0, limit);

  return {
    dimension,
    recent_window_ms: recentWindowMs,
    baseline_window_ms: baselineWindowMs,
    min_samples: minSamples,
    threshold_ratio: thresholdRatio,
    min_delta_ms: minDeltaMs,
    recent_event_count: recentEventCount,
    baseline_event_count: baselineEventCount,
    malformed_timestamp_count: malformedTimestampCount,
    skipped_latency_event_count: skippedLatencyEventCount,
    candidate_bucket_count: buckets.size,
    regression_count: regressions.length,
    omitted_regression_count: Math.max(0, regressions.length - visible.length),
    buckets: visible
  };
}

export function formatLatencyRegressions(report: LatencyRegressionReport, label = "events"): string {
  const lines = [
    `SoulForge Latency Regressions — ${label}`,
    `Window: recent=${formatWindow(report.recent_window_ms)} baseline=${formatWindow(report.baseline_window_ms)}; dimension=${report.dimension}`,
    `Events: recent=${String(report.recent_event_count)} baseline=${String(report.baseline_event_count)} malformed_timestamps=${String(report.malformed_timestamp_count)} skipped=${String(report.skipped_latency_event_count)}`,
    `Threshold: ratio>=${report.threshold_ratio.toFixed(2)} delta>=${String(report.min_delta_ms)}ms min_samples=${String(report.min_samples)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No latency regressions found.");
    return lines.join("\n");
  }

  lines.push("Regressions:");
  for (const bucket of report.buckets) {
    lines.push(
      `- ${bucket.key}: p95 ${String(bucket.baseline_p95_ms)}ms → ${String(bucket.recent_p95_ms)}ms (+${String(bucket.delta_ms)}ms, ${bucket.ratio.toFixed(2)}x; samples ${String(bucket.baseline_count)}→${String(bucket.recent_count)})`
    );
  }

  if (report.omitted_regression_count > 0) {
    lines.push(`... ${String(report.omitted_regression_count)} regression${report.omitted_regression_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function freezeBucket(bucket: MutableBucket, dimension: LatencyRegressionDimension): LatencyRegressionBucket {
  const baselineP95 = percentile(bucket.baseline, 0.95);
  const recentP95 = percentile(bucket.recent, 0.95);
  const deltaMs = Math.max(0, recentP95 - baselineP95);
  const ratio = baselineP95 === 0 ? Number.POSITIVE_INFINITY : roundRatio(recentP95 / baselineP95);

  return {
    key: bucket.key,
    dimension,
    recent_count: bucket.recent.length,
    baseline_count: bucket.baseline.length,
    recent_p95_ms: recentP95,
    baseline_p95_ms: baselineP95,
    delta_ms: deltaMs,
    ratio,
    status: "regressed"
  };
}

function dimensionKey(event: ObservationEvent, dimension: LatencyRegressionDimension): string {
  switch (dimension) {
    case "name": return event.name.trim() || "unknown-name";
    case "tool": return event.tool?.trim() || "unknown-tool";
    case "soul_version": return event.soul_version?.trim() || "unknown-soul";
    case "session_id": return event.session_id?.trim() || "unknown-session";
    case "trace_id": return event.trace_id.trim() || "unknown-trace";
  }
}

function resolveNow(value: Date | string | undefined): number {
  if (value === undefined) return Date.now();
  const timestamp = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw new Error("Latency regression now must be a valid Date or ISO timestamp");
  }
  return timestamp;
}

function validateOptions(
  recentWindowMs: number,
  baselineWindowMs: number,
  minSamples: number,
  thresholdRatio: number,
  minDeltaMs: number,
  limit: number
): void {
  if (!Number.isFinite(recentWindowMs) || recentWindowMs <= 0) {
    throw new Error("Latency regression recentWindowMs must be a positive number");
  }
  if (!Number.isFinite(baselineWindowMs) || baselineWindowMs <= 0) {
    throw new Error("Latency regression baselineWindowMs must be a positive number");
  }
  if (!Number.isInteger(minSamples) || minSamples <= 0) {
    throw new Error("Latency regression minSamples must be a positive integer");
  }
  if (!Number.isFinite(thresholdRatio) || thresholdRatio <= 1) {
    throw new Error("Latency regression thresholdRatio must be greater than 1");
  }
  if (!Number.isFinite(minDeltaMs) || minDeltaMs < 0) {
    throw new Error("Latency regression minDeltaMs must be zero or positive");
  }
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Latency regression limit must be a positive integer");
  }
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil(p * sorted.length) - 1;
  return Math.round(sorted[Math.max(0, Math.min(index, sorted.length - 1))] ?? 0);
}

function roundRatio(value: number): number {
  if (!Number.isFinite(value)) return value;
  return Math.round(value * 100) / 100;
}

function formatWindow(ms: number): string {
  const hours = ms / (60 * 60 * 1000);
  if (Number.isInteger(hours)) return `${String(hours)}h`;
  const minutes = ms / (60 * 1000);
  if (Number.isInteger(minutes)) return `${String(minutes)}m`;
  return `${String(ms)}ms`;
}
