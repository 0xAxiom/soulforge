import type { ObservationEvent } from "./types.js";

export type RetryStormDimension = "name" | "tool" | "trace" | "session";

export interface RetryStormOptions {
  readonly dimension?: RetryStormDimension | undefined;
  readonly minAttempts?: number | undefined;
  readonly minFailures?: number | undefined;
  readonly windowMs?: number | undefined;
  readonly limit?: number | undefined;
}

export interface RetryStormBucket {
  readonly key: string;
  readonly attempts: number;
  readonly failures: number;
  readonly successes: number;
  readonly failure_rate: number;
  readonly first_at?: string | undefined;
  readonly last_at?: string | undefined;
  readonly duration_ms?: number | undefined;
  readonly trace_ids: readonly string[];
  readonly event_names: readonly string[];
  readonly error_classes: readonly string[];
  readonly storm: boolean;
}

export interface RetryStormReport {
  readonly dimension: RetryStormDimension;
  readonly min_attempts: number;
  readonly min_failures: number;
  readonly window_ms?: number | undefined;
  readonly total_buckets: number;
  readonly storm_count: number;
  readonly buckets: readonly RetryStormBucket[];
}

export function detectRetryStorms(
  events: readonly ObservationEvent[],
  options: RetryStormOptions = {}
): RetryStormReport {
  const dimension = options.dimension ?? "name";
  const minAttempts = options.minAttempts ?? 3;
  const minFailures = options.minFailures ?? minAttempts;
  const windowMs = options.windowMs;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;

  validatePositiveInteger(minAttempts, "minAttempts");
  validatePositiveInteger(minFailures, "minFailures");
  validateLimit(limit);
  if (windowMs !== undefined) validatePositiveInteger(windowMs, "windowMs");

  const groups = new Map<string, ObservationEvent[]>();
  for (const event of events) {
    if (!isAttemptEvent(event)) continue;
    const key = bucketKey(event, dimension);
    const bucket = groups.get(key) ?? [];
    bucket.push(event);
    groups.set(key, bucket);
  }

  const buckets = [...groups.entries()]
    .map(([key, bucketEvents]) => summarizeBucket(key, bucketEvents, minAttempts, minFailures, windowMs))
    .filter((bucket) => bucket.attempts > 0)
    .sort(compareBuckets);

  return {
    dimension,
    min_attempts: minAttempts,
    min_failures: minFailures,
    ...(windowMs === undefined ? {} : { window_ms: windowMs }),
    total_buckets: buckets.length,
    storm_count: buckets.filter((bucket) => bucket.storm).length,
    buckets: buckets.slice(0, limit)
  };
}

export function formatRetryStorms(report: RetryStormReport, label = "events"): string {
  const windowText = report.window_ms === undefined ? "any window" : `${String(report.window_ms)}ms window`;
  const lines = [
    `SoulForge Retry Storms — ${label}`,
    `Dimension: ${report.dimension}`,
    `Threshold: attempts>=${String(report.min_attempts)} failures>=${String(report.min_failures)} (${windowText})`,
    `Buckets: ${String(report.total_buckets)} storms=${String(report.storm_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No retry attempts found.");
    return lines.join("\n");
  }

  for (const bucket of report.buckets) {
    const status = bucket.storm ? "storm" : "ok";
    const duration = bucket.duration_ms === undefined ? "unknown-duration" : `${String(bucket.duration_ms)}ms`;
    const errors = bucket.error_classes.length === 0 ? "none" : bucket.error_classes.join(",");
    lines.push(
      `- [${status}] ${bucket.key}: attempts=${String(bucket.attempts)} failures=${String(bucket.failures)} successes=${String(bucket.successes)} failure_rate=${bucket.failure_rate.toFixed(2)} duration=${duration} errors=${errors}`
    );
  }
  if (report.buckets.length < report.total_buckets) {
    lines.push(`… ${String(report.total_buckets - report.buckets.length)} more bucket(s) omitted by limit.`);
  }
  return lines.join("\n");
}

function summarizeBucket(
  key: string,
  events: readonly ObservationEvent[],
  minAttempts: number,
  minFailures: number,
  windowMs: number | undefined
): RetryStormBucket {
  const sorted = [...events].sort(compareEventsByTime);
  const windowed = windowMs === undefined ? sorted : densestWindow(sorted, windowMs);
  const failures = windowed.filter(isFailure).length;
  const successes = windowed.length - failures;
  const firstMs = parseTime(windowed[0]?.at);
  const lastMs = parseTime(windowed.at(-1)?.at);
  const durationMs = firstMs === undefined || lastMs === undefined ? undefined : Math.max(0, lastMs - firstMs);

  return {
    key,
    attempts: windowed.length,
    failures,
    successes,
    failure_rate: windowed.length === 0 ? 0 : failures / windowed.length,
    ...(windowed[0]?.at === undefined ? {} : { first_at: windowed[0].at }),
    ...(windowed.at(-1)?.at === undefined ? {} : { last_at: windowed.at(-1)?.at }),
    ...(durationMs === undefined ? {} : { duration_ms: durationMs }),
    trace_ids: uniqueSorted(windowed.map((event) => normalize(event.trace_id, "unknown-trace"))),
    event_names: uniqueSorted(windowed.map((event) => event.name)),
    error_classes: uniqueSorted(windowed.map((event) => event.error?.error_class ?? (isFailure(event) ? "failed_event" : "")).filter((value) => value !== "")),
    storm: windowed.length >= minAttempts && failures >= minFailures
  };
}

function densestWindow(events: readonly ObservationEvent[], windowMs: number): readonly ObservationEvent[] {
  let best: readonly ObservationEvent[] = [];
  for (let start = 0; start < events.length; start += 1) {
    const startMs = parseTime(events[start]?.at);
    if (startMs === undefined) continue;
    const window: ObservationEvent[] = [];
    for (let end = start; end < events.length; end += 1) {
      const endMs = parseTime(events[end]?.at);
      if (endMs === undefined) continue;
      if (endMs - startMs <= windowMs) window.push(events[end] as ObservationEvent);
    }
    if (window.length > best.length || (window.length === best.length && window.filter(isFailure).length > best.filter(isFailure).length)) {
      best = window;
    }
  }
  return best;
}

function isAttemptEvent(event: ObservationEvent): boolean {
  return event.kind === "tool_call" || event.kind === "error" || !event.ok;
}

function isFailure(event: ObservationEvent): boolean {
  return event.kind === "error" || !event.ok;
}

function bucketKey(event: ObservationEvent, dimension: RetryStormDimension): string {
  if (dimension === "tool") return normalize(event.tool, "unknown-tool");
  if (dimension === "trace") return normalize(event.trace_id, "unknown-trace");
  if (dimension === "session") return normalize(event.session_id, "unknown-session");
  return event.name;
}

function compareBuckets(a: RetryStormBucket, b: RetryStormBucket): number {
  if (a.storm !== b.storm) return a.storm ? -1 : 1;
  if (b.failures !== a.failures) return b.failures - a.failures;
  if (b.attempts !== a.attempts) return b.attempts - a.attempts;
  return a.key.localeCompare(b.key);
}

function compareEventsByTime(a: ObservationEvent, b: ObservationEvent): number {
  const aMs = parseTime(a.at) ?? Number.POSITIVE_INFINITY;
  const bMs = parseTime(b.at) ?? Number.POSITIVE_INFINITY;
  if (aMs !== bMs) return aMs - bMs;
  return a.name.localeCompare(b.name);
}

function parseTime(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function normalize(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? fallback : trimmed;
}

function uniqueSorted(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function validatePositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Retry storm ${name} must be a positive integer`);
  }
}

function validateLimit(limit: number): void {
  if ((!Number.isFinite(limit) && limit !== Number.POSITIVE_INFINITY) || limit <= 0) {
    throw new Error("Retry storm limit must be a positive integer");
  }
}
