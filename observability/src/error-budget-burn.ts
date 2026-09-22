import type { ObservationEvent } from "./types.js";

export type ErrorBudgetBurnDimension = "name" | "tool" | "soul_version" | "session_id" | "trace_id";
export type ErrorBudgetBurnStatus = "healthy" | "watch" | "page";

export interface ErrorBudgetBurnOptions {
  readonly dimension?: ErrorBudgetBurnDimension | undefined;
  readonly now?: Date | string | undefined;
  readonly shortWindowMs?: number | undefined;
  readonly longWindowMs?: number | undefined;
  readonly targetSuccessRate?: number | undefined;
  readonly pageBurnRate?: number | undefined;
  readonly watchBurnRate?: number | undefined;
  readonly minEvents?: number | undefined;
  readonly limit?: number | undefined;
}

export interface ErrorBudgetBurnBucket {
  readonly key: string;
  readonly dimension: ErrorBudgetBurnDimension;
  readonly short_event_count: number;
  readonly short_failure_count: number;
  readonly short_error_rate: number;
  readonly short_burn_rate: number;
  readonly long_event_count: number;
  readonly long_failure_count: number;
  readonly long_error_rate: number;
  readonly long_burn_rate: number;
  readonly status: ErrorBudgetBurnStatus;
}

export interface ErrorBudgetBurnReport {
  readonly dimension: ErrorBudgetBurnDimension;
  readonly short_window_ms: number;
  readonly long_window_ms: number;
  readonly target_success_rate: number;
  readonly allowed_error_rate: number;
  readonly page_burn_rate: number;
  readonly watch_burn_rate: number;
  readonly min_events: number;
  readonly malformed_timestamp_count: number;
  readonly outside_long_window_count: number;
  readonly bucket_count: number;
  readonly page_count: number;
  readonly watch_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly ErrorBudgetBurnBucket[];
}

interface MutableBucket {
  readonly key: string;
  shortEvents: number;
  shortFailures: number;
  longEvents: number;
  longFailures: number;
}

const DEFAULT_SHORT_WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_LONG_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_TARGET_SUCCESS_RATE = 0.99;
const DEFAULT_PAGE_BURN_RATE = 14.4;
const DEFAULT_WATCH_BURN_RATE = 2;
const DEFAULT_MIN_EVENTS = 1;

export function buildErrorBudgetBurnReport(
  events: readonly ObservationEvent[],
  options: ErrorBudgetBurnOptions = {}
): ErrorBudgetBurnReport {
  const dimension = options.dimension ?? "tool";
  const shortWindowMs = options.shortWindowMs ?? DEFAULT_SHORT_WINDOW_MS;
  const longWindowMs = options.longWindowMs ?? DEFAULT_LONG_WINDOW_MS;
  const targetSuccessRate = options.targetSuccessRate ?? DEFAULT_TARGET_SUCCESS_RATE;
  const pageBurnRate = options.pageBurnRate ?? DEFAULT_PAGE_BURN_RATE;
  const watchBurnRate = options.watchBurnRate ?? DEFAULT_WATCH_BURN_RATE;
  const minEvents = options.minEvents ?? DEFAULT_MIN_EVENTS;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const nowMs = resolveNow(options.now);
  validateOptions(shortWindowMs, longWindowMs, targetSuccessRate, pageBurnRate, watchBurnRate, minEvents, limit);

  const allowedErrorRate = 1 - targetSuccessRate;
  const shortStartMs = nowMs - shortWindowMs;
  const longStartMs = nowMs - longWindowMs;
  const buckets = new Map<string, MutableBucket>();
  let malformedTimestampCount = 0;
  let outsideLongWindowCount = 0;

  for (const event of events) {
    const timestamp = Date.parse(event.at);
    if (!Number.isFinite(timestamp)) {
      malformedTimestampCount += 1;
      continue;
    }
    if (timestamp <= longStartMs || timestamp > nowMs) {
      outsideLongWindowCount += 1;
      continue;
    }

    const bucket = getBucket(buckets, dimensionKey(event, dimension));
    bucket.longEvents += 1;
    if (!event.ok) bucket.longFailures += 1;

    if (timestamp > shortStartMs) {
      bucket.shortEvents += 1;
      if (!event.ok) bucket.shortFailures += 1;
    }
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension, allowedErrorRate, pageBurnRate, watchBurnRate, minEvents))
    .sort((a, b) => {
      const byStatus = statusWeight(b.status) - statusWeight(a.status);
      if (byStatus !== 0) return byStatus;
      const byBurn = Math.max(b.short_burn_rate, b.long_burn_rate) - Math.max(a.short_burn_rate, a.long_burn_rate);
      if (byBurn !== 0) return byBurn;
      const byFailures = b.long_failure_count - a.long_failure_count;
      if (byFailures !== 0) return byFailures;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    short_window_ms: shortWindowMs,
    long_window_ms: longWindowMs,
    target_success_rate: targetSuccessRate,
    allowed_error_rate: roundRate(allowedErrorRate),
    page_burn_rate: pageBurnRate,
    watch_burn_rate: watchBurnRate,
    min_events: minEvents,
    malformed_timestamp_count: malformedTimestampCount,
    outside_long_window_count: outsideLongWindowCount,
    bucket_count: frozen.length,
    page_count: frozen.filter((bucket) => bucket.status === "page").length,
    watch_count: frozen.filter((bucket) => bucket.status === "watch").length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    buckets: visible
  };
}

export function formatErrorBudgetBurnReport(report: ErrorBudgetBurnReport, label = "events"): string {
  const lines = [
    `SoulForge Error Budget Burn — ${label}`,
    `Windows: short=${formatWindow(report.short_window_ms)} long=${formatWindow(report.long_window_ms)}; dimension=${report.dimension}; target_success=${(report.target_success_rate * 100).toFixed(2)}%; allowed_error=${(report.allowed_error_rate * 100).toFixed(2)}%`,
    `Thresholds: page>=${report.page_burn_rate.toFixed(2)}x watch>=${report.watch_burn_rate.toFixed(2)}x; min_events=${String(report.min_events)}; buckets=${String(report.bucket_count)} page=${String(report.page_count)} watch=${String(report.watch_count)} malformed_timestamps=${String(report.malformed_timestamp_count)} outside_window=${String(report.outside_long_window_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No events found in the long window.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    lines.push(
      `- ${bucket.key}: ${bucket.status} short=${bucket.short_burn_rate.toFixed(2)}x (${String(bucket.short_failure_count)}/${String(bucket.short_event_count)} failed) long=${bucket.long_burn_rate.toFixed(2)}x (${String(bucket.long_failure_count)}/${String(bucket.long_event_count)} failed)`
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
  const bucket: MutableBucket = { key, shortEvents: 0, shortFailures: 0, longEvents: 0, longFailures: 0 };
  buckets.set(key, bucket);
  return bucket;
}

function freezeBucket(
  bucket: MutableBucket,
  dimension: ErrorBudgetBurnDimension,
  allowedErrorRate: number,
  pageBurnRate: number,
  watchBurnRate: number,
  minEvents: number
): ErrorBudgetBurnBucket {
  const shortErrorRate = rate(bucket.shortFailures, bucket.shortEvents);
  const longErrorRate = rate(bucket.longFailures, bucket.longEvents);
  const shortBurnRate = burnRate(shortErrorRate, allowedErrorRate);
  const longBurnRate = burnRate(longErrorRate, allowedErrorRate);
  const enoughShortEvidence = bucket.shortEvents >= minEvents;
  const enoughLongEvidence = bucket.longEvents >= minEvents;
  const status = statusFor(shortBurnRate, longBurnRate, enoughShortEvidence, enoughLongEvidence, pageBurnRate, watchBurnRate);

  return {
    key: bucket.key,
    dimension,
    short_event_count: bucket.shortEvents,
    short_failure_count: bucket.shortFailures,
    short_error_rate: roundRate(shortErrorRate),
    short_burn_rate: roundRate(shortBurnRate),
    long_event_count: bucket.longEvents,
    long_failure_count: bucket.longFailures,
    long_error_rate: roundRate(longErrorRate),
    long_burn_rate: roundRate(longBurnRate),
    status
  };
}

function statusFor(
  shortBurnRate: number,
  longBurnRate: number,
  enoughShortEvidence: boolean,
  enoughLongEvidence: boolean,
  pageBurnRate: number,
  watchBurnRate: number
): ErrorBudgetBurnStatus {
  if ((enoughShortEvidence && shortBurnRate >= pageBurnRate) || (enoughLongEvidence && longBurnRate >= pageBurnRate)) {
    return "page";
  }
  if ((enoughShortEvidence && shortBurnRate >= watchBurnRate) || (enoughLongEvidence && longBurnRate >= watchBurnRate)) {
    return "watch";
  }
  return "healthy";
}

function dimensionKey(event: ObservationEvent, dimension: ErrorBudgetBurnDimension): string {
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
  if (!Number.isFinite(timestamp)) throw new Error("Error budget burn now must be a valid Date or ISO timestamp");
  return timestamp;
}

function validateOptions(
  shortWindowMs: number,
  longWindowMs: number,
  targetSuccessRate: number,
  pageBurnRate: number,
  watchBurnRate: number,
  minEvents: number,
  limit: number
): void {
  if (!Number.isFinite(shortWindowMs) || shortWindowMs <= 0) throw new Error("Error budget burn shortWindowMs must be a positive number");
  if (!Number.isFinite(longWindowMs) || longWindowMs <= 0) throw new Error("Error budget burn longWindowMs must be a positive number");
  if (shortWindowMs > longWindowMs) throw new Error("Error budget burn shortWindowMs must be <= longWindowMs");
  if (!Number.isFinite(targetSuccessRate) || targetSuccessRate <= 0 || targetSuccessRate >= 1) {
    throw new Error("Error budget burn targetSuccessRate must be > 0 and < 1");
  }
  if (!Number.isFinite(pageBurnRate) || pageBurnRate <= 0) throw new Error("Error budget burn pageBurnRate must be a positive number");
  if (!Number.isFinite(watchBurnRate) || watchBurnRate <= 0) throw new Error("Error budget burn watchBurnRate must be a positive number");
  if (watchBurnRate > pageBurnRate) throw new Error("Error budget burn watchBurnRate must be <= pageBurnRate");
  if (!Number.isInteger(minEvents) || minEvents <= 0) throw new Error("Error budget burn minEvents must be a positive integer");
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Error budget burn limit must be a positive integer");
  }
}

function rate(count: number, total: number): number {
  return total === 0 ? 0 : count / total;
}

function burnRate(errorRate: number, allowedErrorRate: number): number {
  return allowedErrorRate <= 0 ? (errorRate > 0 ? Number.POSITIVE_INFINITY : 0) : errorRate / allowedErrorRate;
}

function statusWeight(status: ErrorBudgetBurnStatus): number {
  switch (status) {
    case "page": return 3;
    case "watch": return 2;
    case "healthy": return 1;
  }
}

function roundRate(value: number): number {
  if (!Number.isFinite(value)) return value;
  return Math.round(value * 1000) / 1000;
}

function formatWindow(ms: number): string {
  const hours = ms / (60 * 60 * 1000);
  if (Number.isInteger(hours)) return `${String(hours)}h`;
  const minutes = ms / (60 * 1000);
  if (Number.isInteger(minutes)) return `${String(minutes)}m`;
  return `${String(ms)}ms`;
}
