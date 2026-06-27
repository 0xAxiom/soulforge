import type { ObservationEvent } from "./types.js";

export type LatencyDashboardDimension = "name" | "tool" | "soul_version" | "session_id" | "trace_id";

export interface LatencyDashboardOptions {
  readonly dimension?: LatencyDashboardDimension | undefined;
  readonly sloMs?: number | undefined;
  readonly includeFailures?: boolean | undefined;
  readonly limit?: number | undefined;
}

export interface LatencyDashboardBucket {
  readonly key: string;
  readonly dimension: LatencyDashboardDimension;
  readonly events: number;
  readonly failures: number;
  readonly min_ms: number;
  readonly p50_ms: number;
  readonly p95_ms: number;
  readonly p99_ms: number;
  readonly max_ms: number;
  readonly avg_ms: number;
  readonly slo_ms?: number | undefined;
  readonly slo_violations: number;
  readonly slo_violation_rate: number;
  readonly first_seen_at?: string | undefined;
  readonly last_seen_at?: string | undefined;
}

export interface LatencyDashboardReport {
  readonly dimension: LatencyDashboardDimension;
  readonly total_events: number;
  readonly failures: number;
  readonly slo_ms?: number | undefined;
  readonly slo_violations: number;
  readonly buckets: readonly LatencyDashboardBucket[];
}

interface MutableBucket {
  key: string;
  dimension: LatencyDashboardDimension;
  events: number;
  failures: number;
  durations: number[];
  sloViolations: number;
  first_seen_at?: string | undefined;
  last_seen_at?: string | undefined;
}

export function buildLatencyDashboard(
  events: readonly ObservationEvent[],
  options: LatencyDashboardOptions = {}
): LatencyDashboardReport {
  const dimension = options.dimension ?? "name";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);
  if (options.sloMs !== undefined && (!Number.isFinite(options.sloMs) || options.sloMs < 0)) {
    throw new Error("Latency SLO must be a finite non-negative number");
  }

  const buckets = new Map<string, MutableBucket>();
  let totalEvents = 0;
  let failures = 0;
  let sloViolations = 0;

  for (const event of events) {
    if (event.kind !== "latency" || event.duration_ms === undefined) continue;
    if (!Number.isFinite(event.duration_ms) || event.duration_ms < 0) continue;
    if (event.ok === false && options.includeFailures === false) continue;

    const key = dimensionValue(event, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      dimension,
      events: 0,
      failures: 0,
      durations: [],
      sloViolations: 0
    };

    bucket.events += 1;
    bucket.durations.push(event.duration_ms);
    bucket.failures += event.ok === false ? 1 : 0;
    if (options.sloMs !== undefined && event.duration_ms > options.sloMs) {
      bucket.sloViolations += 1;
    }
    bucket.first_seen_at = earlier(bucket.first_seen_at, event.at);
    bucket.last_seen_at = later(bucket.last_seen_at, event.at);
    buckets.set(key, bucket);

    totalEvents += 1;
    failures += event.ok === false ? 1 : 0;
    if (options.sloMs !== undefined && event.duration_ms > options.sloMs) sloViolations += 1;
  }

  const sorted = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, options.sloMs))
    .sort((a, b) => {
      const byP95 = b.p95_ms - a.p95_ms;
      if (byP95 !== 0) return byP95;
      const byMax = b.max_ms - a.max_ms;
      if (byMax !== 0) return byMax;
      return a.key.localeCompare(b.key);
    })
    .slice(0, limit);

  return {
    dimension,
    total_events: totalEvents,
    failures,
    slo_ms: options.sloMs,
    slo_violations: sloViolations,
    buckets: sorted
  };
}

export function formatLatencyDashboard(report: LatencyDashboardReport, label = "events"): string {
  const lines = [
    `SoulForge Latency Dashboard — ${label}`,
    `Dimension: ${report.dimension}`,
    `Events: ${report.total_events}`,
    `Failures: ${report.failures}`
  ];
  if (report.slo_ms !== undefined) {
    lines.push(`SLO: ${report.slo_ms}ms (${report.slo_violations} violation${report.slo_violations === 1 ? "" : "s"})`);
  }

  if (report.buckets.length === 0) {
    lines.push("No latency events found.");
    return lines.join("\n");
  }

  lines.push("Slowest buckets by p95:");
  for (const bucket of report.buckets) {
    const window = bucket.first_seen_at === bucket.last_seen_at
      ? bucket.first_seen_at
      : `${bucket.first_seen_at ?? "?"} → ${bucket.last_seen_at ?? "?"}`;
    const slo = bucket.slo_ms === undefined
      ? ""
      : `, slo_violations=${bucket.slo_violations} (${bucket.slo_violation_rate.toFixed(2)}%)`;
    lines.push(
      `- ${bucket.key}: p50=${bucket.p50_ms}ms p95=${bucket.p95_ms}ms p99=${bucket.p99_ms}ms max=${bucket.max_ms}ms avg=${bucket.avg_ms}ms events=${bucket.events} failures=${bucket.failures}${slo} [${window ?? "no timestamp"}]`
    );
  }
  return lines.join("\n");
}

function freezeBucket(bucket: MutableBucket, sloMs: number | undefined): LatencyDashboardBucket {
  const sorted = [...bucket.durations].sort((a, b) => a - b);
  const events = sorted.length;
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    key: bucket.key,
    dimension: bucket.dimension,
    events,
    failures: bucket.failures,
    min_ms: sorted[0] ?? 0,
    p50_ms: percentile(sorted, 50),
    p95_ms: percentile(sorted, 95),
    p99_ms: percentile(sorted, 99),
    max_ms: sorted[events - 1] ?? 0,
    avg_ms: round(events === 0 ? 0 : sum / events),
    slo_ms: sloMs,
    slo_violations: bucket.sloViolations,
    slo_violation_rate: events === 0 ? 0 : round((bucket.sloViolations / events) * 100),
    first_seen_at: bucket.first_seen_at,
    last_seen_at: bucket.last_seen_at
  };
}

function percentile(sortedValues: readonly number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const index = Math.ceil((p / 100) * sortedValues.length) - 1;
  return sortedValues[Math.max(0, Math.min(sortedValues.length - 1, index))] ?? 0;
}

function dimensionValue(event: ObservationEvent, dimension: LatencyDashboardDimension): string {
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
    throw new Error("Latency dashboard limit must be a positive integer");
  }
}

function earlier(current: string | undefined, next: string): string {
  if (current === undefined) return next;
  return next < current ? next : current;
}

function later(current: string | undefined, next: string): string {
  if (current === undefined) return next;
  return next > current ? next : current;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
