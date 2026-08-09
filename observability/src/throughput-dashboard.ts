import type { ObservationEvent } from "./types.js";

export type ThroughputDimension = "name" | "tool" | "soul_version" | "session_id" | "trace_id";

export interface ThroughputDashboardOptions {
  readonly dimension?: ThroughputDimension | undefined;
  readonly now?: Date | string | undefined;
  readonly windowMs?: number | undefined;
  readonly limit?: number | undefined;
}

export interface ThroughputBucket {
  readonly key: string;
  readonly dimension: ThroughputDimension;
  readonly event_count: number;
  readonly success_count: number;
  readonly failure_count: number;
  readonly events_per_minute: number;
  readonly failure_rate: number;
  readonly first_seen_at: string;
  readonly last_seen_at: string;
}

export interface ThroughputDashboardReport {
  readonly dimension: ThroughputDimension;
  readonly window_ms: number;
  readonly event_count: number;
  readonly success_count: number;
  readonly failure_count: number;
  readonly malformed_timestamp_count: number;
  readonly outside_window_count: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly ThroughputBucket[];
}

interface MutableBucket {
  readonly key: string;
  event_count: number;
  success_count: number;
  failure_count: number;
  first_seen_ms: number;
  last_seen_ms: number;
  first_seen_at: string;
  last_seen_at: string;
}

const DEFAULT_WINDOW_MS = 60 * 60 * 1000;

export function buildThroughputDashboard(
  events: readonly ObservationEvent[],
  options: ThroughputDashboardOptions = {}
): ThroughputDashboardReport {
  const dimension = options.dimension ?? "tool";
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const nowMs = resolveNow(options.now);
  validateOptions(windowMs, limit);

  const windowStartMs = nowMs - windowMs;
  const buckets = new Map<string, MutableBucket>();
  let eventCount = 0;
  let successCount = 0;
  let failureCount = 0;
  let malformedTimestampCount = 0;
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

    const key = dimensionKey(event, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      event_count: 0,
      success_count: 0,
      failure_count: 0,
      first_seen_ms: timestamp,
      last_seen_ms: timestamp,
      first_seen_at: event.at,
      last_seen_at: event.at
    };

    bucket.event_count += 1;
    eventCount += 1;
    if (event.ok) {
      bucket.success_count += 1;
      successCount += 1;
    } else {
      bucket.failure_count += 1;
      failureCount += 1;
    }
    if (timestamp < bucket.first_seen_ms) {
      bucket.first_seen_ms = timestamp;
      bucket.first_seen_at = event.at;
    }
    if (timestamp > bucket.last_seen_ms) {
      bucket.last_seen_ms = timestamp;
      bucket.last_seen_at = event.at;
    }
    buckets.set(key, bucket);
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension, windowMs))
    .sort((a, b) => {
      const byVolume = b.event_count - a.event_count;
      if (byVolume !== 0) return byVolume;
      const byFailureRate = b.failure_rate - a.failure_rate;
      if (byFailureRate !== 0) return byFailureRate;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    window_ms: windowMs,
    event_count: eventCount,
    success_count: successCount,
    failure_count: failureCount,
    malformed_timestamp_count: malformedTimestampCount,
    outside_window_count: outsideWindowCount,
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    buckets: visible
  };
}

export function formatThroughputDashboard(report: ThroughputDashboardReport, label = "events"): string {
  const lines = [
    `SoulForge Throughput Dashboard — ${label}`,
    `Window: ${formatWindow(report.window_ms)}; dimension=${report.dimension}`,
    `Events: total=${String(report.event_count)} ok=${String(report.success_count)} failed=${String(report.failure_count)} malformed_timestamps=${String(report.malformed_timestamp_count)} outside_window=${String(report.outside_window_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No events found in window.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    lines.push(
      `- ${bucket.key}: ${String(bucket.event_count)} events (${bucket.events_per_minute.toFixed(2)}/min), failed=${String(bucket.failure_count)} (${(bucket.failure_rate * 100).toFixed(1)}%), ${bucket.first_seen_at} → ${bucket.last_seen_at}`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function freezeBucket(bucket: MutableBucket, dimension: ThroughputDimension, windowMs: number): ThroughputBucket {
  return {
    key: bucket.key,
    dimension,
    event_count: bucket.event_count,
    success_count: bucket.success_count,
    failure_count: bucket.failure_count,
    events_per_minute: roundRate(bucket.event_count / (windowMs / 60_000)),
    failure_rate: roundRate(bucket.failure_count / bucket.event_count),
    first_seen_at: bucket.first_seen_at,
    last_seen_at: bucket.last_seen_at
  };
}

function dimensionKey(event: ObservationEvent, dimension: ThroughputDimension): string {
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
    throw new Error("Throughput dashboard now must be a valid Date or ISO timestamp");
  }
  return timestamp;
}

function validateOptions(windowMs: number, limit: number): void {
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new Error("Throughput dashboard windowMs must be a positive number");
  }
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Throughput dashboard limit must be a positive integer");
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
