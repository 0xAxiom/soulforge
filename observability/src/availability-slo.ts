import type { ObservationEvent } from "./types.js";

export type AvailabilitySloDimension = "name" | "tool" | "soul_version" | "session_id" | "trace_id";

export interface AvailabilitySloOptions {
  readonly dimension?: AvailabilitySloDimension | undefined;
  readonly now?: Date | string | undefined;
  readonly windowMs?: number | undefined;
  readonly targetSuccessRate?: number | undefined;
  readonly latencySloMs?: number | undefined;
  readonly limit?: number | undefined;
}

export interface AvailabilitySloBucket {
  readonly key: string;
  readonly dimension: AvailabilitySloDimension;
  readonly event_count: number;
  readonly success_count: number;
  readonly failure_count: number;
  readonly success_rate: number;
  readonly error_budget_remaining: number;
  readonly latency_event_count: number;
  readonly latency_slo_violation_count: number;
  readonly latency_slo_violation_rate: number;
  readonly status: "healthy" | "at_risk" | "breached";
}

export interface AvailabilitySloReport {
  readonly dimension: AvailabilitySloDimension;
  readonly window_ms: number;
  readonly target_success_rate: number;
  readonly latency_slo_ms: number | null;
  readonly event_count: number;
  readonly failure_count: number;
  readonly malformed_timestamp_count: number;
  readonly malformed_latency_count: number;
  readonly outside_window_count: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly AvailabilitySloBucket[];
}

interface MutableBucket {
  readonly key: string;
  event_count: number;
  success_count: number;
  failure_count: number;
  latency_event_count: number;
  latency_slo_violation_count: number;
}

const DEFAULT_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_TARGET_SUCCESS_RATE = 0.99;

export function buildAvailabilitySloReport(
  events: readonly ObservationEvent[],
  options: AvailabilitySloOptions = {}
): AvailabilitySloReport {
  const dimension = options.dimension ?? "tool";
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const targetSuccessRate = options.targetSuccessRate ?? DEFAULT_TARGET_SUCCESS_RATE;
  const latencySloMs = options.latencySloMs;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const nowMs = resolveNow(options.now);
  validateOptions(windowMs, targetSuccessRate, latencySloMs, limit);

  const windowStartMs = nowMs - windowMs;
  const buckets = new Map<string, MutableBucket>();
  let eventCount = 0;
  let failureCount = 0;
  let malformedTimestampCount = 0;
  let malformedLatencyCount = 0;
  let outsideWindowCount = 0;

  for (const event of events) {
    const timestamp = Date.parse(event.at);
    if (!Number.isFinite(timestamp)) {
      malformedTimestampCount += 1;
      continue;
    }
    if (timestamp <= windowStartMs || timestamp > nowMs) {
      outsideWindowCount += 1;
      continue;
    }

    const bucket = getBucket(buckets, dimensionKey(event, dimension));
    bucket.event_count += 1;
    eventCount += 1;

    if (event.ok) {
      bucket.success_count += 1;
    } else {
      bucket.failure_count += 1;
      failureCount += 1;
    }

    if (event.duration_ms !== undefined) {
      if (!Number.isFinite(event.duration_ms) || event.duration_ms < 0) {
        malformedLatencyCount += 1;
      } else if (latencySloMs !== undefined) {
        bucket.latency_event_count += 1;
        if (event.duration_ms > latencySloMs) {
          bucket.latency_slo_violation_count += 1;
        }
      }
    }
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension, targetSuccessRate))
    .sort((a, b) => {
      const statusRank = statusWeight(b.status) - statusWeight(a.status);
      if (statusRank !== 0) return statusRank;
      const byBudget = a.error_budget_remaining - b.error_budget_remaining;
      if (byBudget !== 0) return byBudget;
      const byFailures = b.failure_count - a.failure_count;
      if (byFailures !== 0) return byFailures;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    window_ms: windowMs,
    target_success_rate: targetSuccessRate,
    latency_slo_ms: latencySloMs ?? null,
    event_count: eventCount,
    failure_count: failureCount,
    malformed_timestamp_count: malformedTimestampCount,
    malformed_latency_count: malformedLatencyCount,
    outside_window_count: outsideWindowCount,
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    buckets: visible
  };
}

export function formatAvailabilitySloReport(report: AvailabilitySloReport, label = "events"): string {
  const latencyLabel = report.latency_slo_ms === null ? "disabled" : `${String(report.latency_slo_ms)}ms`;
  const lines = [
    `SoulForge Availability SLO — ${label}`,
    `Window: ${formatWindow(report.window_ms)}; dimension=${report.dimension}; target_success=${(report.target_success_rate * 100).toFixed(2)}%; latency_slo=${latencyLabel}`,
    `Events: total=${String(report.event_count)} failed=${String(report.failure_count)} malformed_timestamps=${String(report.malformed_timestamp_count)} malformed_latency=${String(report.malformed_latency_count)} outside_window=${String(report.outside_window_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No events found in window.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    lines.push(
      `- ${bucket.key}: ${bucket.status}, success=${(bucket.success_rate * 100).toFixed(1)}%, failures=${String(bucket.failure_count)}, error_budget_remaining=${(bucket.error_budget_remaining * 100).toFixed(1)}%, latency_violations=${String(bucket.latency_slo_violation_count)}/${String(bucket.latency_event_count)}`
    );
  }
  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }
  return lines.join("\n");
}

function getBucket(buckets: Map<string, MutableBucket>, key: string): MutableBucket {
  const existing = buckets.get(key);
  if (existing !== undefined) return existing;
  const bucket: MutableBucket = {
    key,
    event_count: 0,
    success_count: 0,
    failure_count: 0,
    latency_event_count: 0,
    latency_slo_violation_count: 0
  };
  buckets.set(key, bucket);
  return bucket;
}

function freezeBucket(bucket: MutableBucket, dimension: AvailabilitySloDimension, targetSuccessRate: number): AvailabilitySloBucket {
  const successRate = bucket.event_count === 0 ? 1 : roundRate(bucket.success_count / bucket.event_count);
  const allowedFailureRate = 1 - targetSuccessRate;
  const observedFailureRate = bucket.event_count === 0 ? 0 : bucket.failure_count / bucket.event_count;
  const errorBudgetRemaining = allowedFailureRate <= 0 ? (observedFailureRate === 0 ? 1 : 0) : roundRate((allowedFailureRate - observedFailureRate) / allowedFailureRate);
  const latencyViolationRate = bucket.latency_event_count === 0 ? 0 : roundRate(bucket.latency_slo_violation_count / bucket.latency_event_count);
  return {
    key: bucket.key,
    dimension,
    event_count: bucket.event_count,
    success_count: bucket.success_count,
    failure_count: bucket.failure_count,
    success_rate: successRate,
    error_budget_remaining: errorBudgetRemaining,
    latency_event_count: bucket.latency_event_count,
    latency_slo_violation_count: bucket.latency_slo_violation_count,
    latency_slo_violation_rate: latencyViolationRate,
    status: statusFor(successRate, targetSuccessRate, errorBudgetRemaining, latencyViolationRate)
  };
}

function statusFor(successRate: number, targetSuccessRate: number, errorBudgetRemaining: number, latencyViolationRate: number): AvailabilitySloBucket["status"] {
  if (successRate < targetSuccessRate || latencyViolationRate >= 0.25) return "breached";
  if (errorBudgetRemaining <= 0.25 || latencyViolationRate > 0) return "at_risk";
  return "healthy";
}

function dimensionKey(event: ObservationEvent, dimension: AvailabilitySloDimension): string {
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
  if (!Number.isFinite(timestamp)) throw new Error("Availability SLO now must be a valid Date or ISO timestamp");
  return timestamp;
}

function validateOptions(windowMs: number, targetSuccessRate: number, latencySloMs: number | undefined, limit: number): void {
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new Error("Availability SLO windowMs must be a positive number");
  if (!Number.isFinite(targetSuccessRate) || targetSuccessRate <= 0 || targetSuccessRate > 1) {
    throw new Error("Availability SLO targetSuccessRate must be > 0 and <= 1");
  }
  if (latencySloMs !== undefined && (!Number.isFinite(latencySloMs) || latencySloMs < 0)) {
    throw new Error("Availability SLO latencySloMs must be a non-negative number");
  }
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Availability SLO limit must be a positive integer");
  }
}

function statusWeight(status: AvailabilitySloBucket["status"]): number {
  switch (status) {
    case "breached": return 3;
    case "at_risk": return 2;
    case "healthy": return 1;
  }
}

function roundRate(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function formatWindow(ms: number): string {
  const hours = ms / (60 * 60 * 1000);
  if (Number.isInteger(hours)) return `${String(hours)}h`;
  const minutes = ms / (60 * 1000);
  if (Number.isInteger(minutes)) return `${String(minutes)}m`;
  return `${String(ms)}ms`;
}
