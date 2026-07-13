import type { ObservationEvent } from "./types.js";

export type ErrorDashboardDimension = "name" | "tool" | "soul_version" | "session_id" | "trace_id";

export interface ErrorDashboardOptions {
  readonly dimension?: ErrorDashboardDimension | undefined;
  readonly limit?: number | undefined;
}

export interface ErrorDashboardBucket {
  readonly key: string;
  readonly dimension: ErrorDashboardDimension;
  readonly events: number;
  readonly failures: number;
  readonly failure_rate: number;
  readonly error_classes: readonly ErrorClassCount[];
  readonly top_error_class?: string | undefined;
  readonly first_seen_at?: string | undefined;
  readonly last_seen_at?: string | undefined;
}

export interface ErrorClassCount {
  readonly error_class: string;
  readonly count: number;
}

export interface ErrorDashboardReport {
  readonly dimension: ErrorDashboardDimension;
  readonly total_events: number;
  readonly failures: number;
  readonly failure_rate: number;
  readonly buckets: readonly ErrorDashboardBucket[];
}

interface MutableBucket {
  key: string;
  dimension: ErrorDashboardDimension;
  events: number;
  failures: number;
  errorClasses: Map<string, number>;
  first_seen_at?: string | undefined;
  last_seen_at?: string | undefined;
}

export function buildErrorDashboard(
  events: readonly ObservationEvent[],
  options: ErrorDashboardOptions = {}
): ErrorDashboardReport {
  const dimension = options.dimension ?? "name";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);

  const buckets = new Map<string, MutableBucket>();
  let totalEvents = 0;
  let failures = 0;

  for (const event of events) {
    const key = dimensionValue(event, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      dimension,
      events: 0,
      failures: 0,
      errorClasses: new Map<string, number>()
    };

    bucket.events += 1;
    totalEvents += 1;

    if (isFailure(event)) {
      bucket.failures += 1;
      failures += 1;
      const errorClass = event.error?.error_class ?? (event.kind === "error" ? "unknown_error" : "failed_event");
      bucket.errorClasses.set(errorClass, (bucket.errorClasses.get(errorClass) ?? 0) + 1);
    }

    bucket.first_seen_at = earlier(bucket.first_seen_at, event.at);
    bucket.last_seen_at = later(bucket.last_seen_at, event.at);
    buckets.set(key, bucket);
  }

  const sorted = [...buckets.values()]
    .map(freezeBucket)
    .sort((a, b) => {
      const byRate = b.failure_rate - a.failure_rate;
      if (byRate !== 0) return byRate;
      const byFailures = b.failures - a.failures;
      if (byFailures !== 0) return byFailures;
      const byEvents = b.events - a.events;
      if (byEvents !== 0) return byEvents;
      return a.key.localeCompare(b.key);
    })
    .slice(0, limit);

  return {
    dimension,
    total_events: totalEvents,
    failures,
    failure_rate: rate(failures, totalEvents),
    buckets: sorted
  };
}

export function formatErrorDashboard(report: ErrorDashboardReport, label = "events"): string {
  const lines = [
    `SoulForge Error Dashboard — ${label}`,
    `Dimension: ${report.dimension}`,
    `Events: ${String(report.total_events)}`,
    `Failures: ${String(report.failures)} (${report.failure_rate.toFixed(2)}%)`
  ];

  if (report.buckets.length === 0) {
    lines.push("No observability events found.");
    return lines.join("\n");
  }

  lines.push("Worst buckets by failure rate:");
  for (const bucket of report.buckets) {
    const window = bucket.first_seen_at === bucket.last_seen_at
      ? bucket.first_seen_at
      : `${bucket.first_seen_at ?? "?"} → ${bucket.last_seen_at ?? "?"}`;
    const classes = bucket.error_classes.length === 0
      ? "none"
      : bucket.error_classes.map((entry) => `${entry.error_class}:${String(entry.count)}`).join(", ");
    lines.push(
      `- ${bucket.key}: failures=${String(bucket.failures)}/${String(bucket.events)} (${bucket.failure_rate.toFixed(2)}%), top=${bucket.top_error_class ?? "none"}, classes=${classes} [${window ?? "no timestamp"}]`
    );
  }
  return lines.join("\n");
}

function freezeBucket(bucket: MutableBucket): ErrorDashboardBucket {
  const errorClasses = [...bucket.errorClasses.entries()]
    .map(([errorClass, count]) => ({ error_class: errorClass, count }))
    .sort((a, b) => b.count - a.count || a.error_class.localeCompare(b.error_class));

  return {
    key: bucket.key,
    dimension: bucket.dimension,
    events: bucket.events,
    failures: bucket.failures,
    failure_rate: rate(bucket.failures, bucket.events),
    error_classes: errorClasses,
    top_error_class: errorClasses[0]?.error_class,
    first_seen_at: bucket.first_seen_at,
    last_seen_at: bucket.last_seen_at
  };
}

function isFailure(event: ObservationEvent): boolean {
  return event.kind === "error" || !event.ok;
}

function dimensionValue(event: ObservationEvent, dimension: ErrorDashboardDimension): string {
  switch (dimension) {
    case "name":
      return event.name;
    case "tool":
      return event.tool ?? "unknown-tool";
    case "soul_version":
      return event.soul_version ?? "unknown-soul";
    case "session_id":
      return event.session_id ?? "unknown-session";
    case "trace_id":
      return event.trace_id;
  }
}

function validateLimit(limit: number): void {
  if ((!Number.isFinite(limit) && limit !== Number.POSITIVE_INFINITY) || limit <= 0) {
    throw new Error("Error dashboard limit must be a positive integer");
  }
}

function rate(count: number, total: number): number {
  if (total === 0) return 0;
  return Math.round((count / total) * 10000) / 100;
}

function earlier(current: string | undefined, next: string): string {
  if (current === undefined) return next;
  return next < current ? next : current;
}

function later(current: string | undefined, next: string): string {
  if (current === undefined) return next;
  return next > current ? next : current;
}
