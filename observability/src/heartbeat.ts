import type { ObservationEvent } from "./types.js";

export type HeartbeatDimension = "name" | "tool" | "soul_version" | "session_id" | "trace_id";
export type HeartbeatStatus = "fresh" | "stale" | "missing";

export interface HeartbeatExpectation {
  readonly key: string;
  readonly maxAgeMs: number;
  readonly description?: string | undefined;
}

export interface HeartbeatOptions {
  readonly dimension?: HeartbeatDimension | undefined;
  readonly now?: Date | string | number | undefined;
  readonly expectations: readonly HeartbeatExpectation[];
  readonly includeUnexpected?: boolean | undefined;
  readonly limit?: number | undefined;
}

export interface HeartbeatBucket {
  readonly key: string;
  readonly dimension: HeartbeatDimension;
  readonly status: HeartbeatStatus;
  readonly events: number;
  readonly last_seen_at?: string | undefined;
  readonly age_ms?: number | undefined;
  readonly max_age_ms?: number | undefined;
  readonly description?: string | undefined;
  readonly last_event_ok?: boolean | undefined;
  readonly malformed_timestamps: number;
}

export interface HeartbeatReport {
  readonly dimension: HeartbeatDimension;
  readonly checked_at: string;
  readonly expected_count: number;
  readonly fresh_count: number;
  readonly stale_count: number;
  readonly missing_count: number;
  readonly unexpected_count: number;
  readonly malformed_timestamps: number;
  readonly total_buckets: number;
  readonly buckets: readonly HeartbeatBucket[];
}

interface LastSeen {
  at: string;
  timeMs: number;
  ok: boolean;
  events: number;
  malformed: number;
}

export function auditHeartbeats(events: readonly ObservationEvent[], options: HeartbeatOptions): HeartbeatReport {
  const dimension = options.dimension ?? "name";
  const nowMs = parseNow(options.now);
  const checkedAt = new Date(nowMs).toISOString();
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);
  validateExpectations(options.expectations);

  const byKey = new Map<string, LastSeen>();
  let malformedTimestamps = 0;

  for (const event of events) {
    const key = dimensionValue(event, dimension);
    const existing = byKey.get(key) ?? { at: "", timeMs: Number.NEGATIVE_INFINITY, ok: event.ok, events: 0, malformed: 0 };
    existing.events += 1;
    const parsed = Date.parse(event.at);
    if (Number.isNaN(parsed)) {
      existing.malformed += 1;
      malformedTimestamps += 1;
      byKey.set(key, existing);
      continue;
    }
    if (parsed >= existing.timeMs) {
      existing.at = event.at;
      existing.timeMs = parsed;
      existing.ok = event.ok;
    }
    byKey.set(key, existing);
  }

  const expectedKeys = new Set(options.expectations.map((expectation) => expectation.key));
  const expectedBuckets = options.expectations.map((expectation) => {
    const seen = byKey.get(expectation.key);
    if (seen === undefined || seen.timeMs === Number.NEGATIVE_INFINITY) {
      return freezeBucket({
        key: expectation.key,
        dimension,
        status: "missing",
        events: seen?.events ?? 0,
        max_age_ms: expectation.maxAgeMs,
        description: expectation.description,
        malformed_timestamps: seen?.malformed ?? 0
      });
    }
    const ageMs = Math.max(0, nowMs - seen.timeMs);
    return freezeBucket({
      key: expectation.key,
      dimension,
      status: ageMs > expectation.maxAgeMs ? "stale" : "fresh",
      events: seen.events,
      last_seen_at: seen.at,
      age_ms: ageMs,
      max_age_ms: expectation.maxAgeMs,
      description: expectation.description,
      last_event_ok: seen.ok,
      malformed_timestamps: seen.malformed
    });
  });

  const unexpectedBuckets = options.includeUnexpected === true
    ? [...byKey.entries()]
      .filter(([key]) => !expectedKeys.has(key))
      .map(([key, seen]) => freezeBucket({
        key,
        dimension,
        status: "fresh",
        events: seen.events,
        last_seen_at: seen.at || undefined,
        age_ms: seen.timeMs === Number.NEGATIVE_INFINITY ? undefined : Math.max(0, nowMs - seen.timeMs),
        last_event_ok: seen.ok,
        malformed_timestamps: seen.malformed
      }))
    : [];

  const allBuckets = [...expectedBuckets, ...unexpectedBuckets].sort(compareBuckets);
  const staleCount = expectedBuckets.filter((bucket) => bucket.status === "stale").length;
  const missingCount = expectedBuckets.filter((bucket) => bucket.status === "missing").length;
  const freshCount = expectedBuckets.filter((bucket) => bucket.status === "fresh").length;

  return {
    dimension,
    checked_at: checkedAt,
    expected_count: options.expectations.length,
    fresh_count: freshCount,
    stale_count: staleCount,
    missing_count: missingCount,
    unexpected_count: unexpectedBuckets.length,
    malformed_timestamps: malformedTimestamps,
    total_buckets: allBuckets.length,
    buckets: allBuckets.slice(0, limit)
  };
}

export function formatHeartbeats(report: HeartbeatReport, label = "heartbeat audit"): string {
  const lines = [
    `SoulForge Heartbeats — ${label}`,
    `Dimension: ${report.dimension}`,
    `Checked: ${report.checked_at}`,
    `Expected: ${String(report.expected_count)} fresh=${String(report.fresh_count)} stale=${String(report.stale_count)} missing=${String(report.missing_count)} unexpected=${String(report.unexpected_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No heartbeat expectations configured.");
    return lines.join("\n");
  }

  for (const bucket of report.buckets) {
    const age = bucket.age_ms === undefined ? "unknown-age" : `${String(bucket.age_ms)}ms`;
    const maxAge = bucket.max_age_ms === undefined ? "no-max" : `${String(bucket.max_age_ms)}ms`;
    const ok = bucket.last_event_ok === undefined ? "unknown" : String(bucket.last_event_ok);
    const note = bucket.description === undefined ? "" : ` — ${bucket.description}`;
    lines.push(`- ${bucket.status} ${bucket.key}: last=${bucket.last_seen_at ?? "never"}, age=${age}/${maxAge}, events=${String(bucket.events)}, ok=${ok}, malformed=${String(bucket.malformed_timestamps)}${note}`);
  }

  return lines.join("\n");
}

function freezeBucket(bucket: HeartbeatBucket): HeartbeatBucket {
  return bucket;
}

function compareBuckets(a: HeartbeatBucket, b: HeartbeatBucket): number {
  const byStatus = statusRank(a.status) - statusRank(b.status);
  if (byStatus !== 0) return byStatus;
  const byAge = (b.age_ms ?? -1) - (a.age_ms ?? -1);
  if (byAge !== 0) return byAge;
  return a.key.localeCompare(b.key);
}

function statusRank(status: HeartbeatStatus): number {
  switch (status) {
    case "missing":
      return 0;
    case "stale":
      return 1;
    case "fresh":
      return 2;
  }
}

function dimensionValue(event: ObservationEvent, dimension: HeartbeatDimension): string {
  switch (dimension) {
    case "name":
      return event.name.trim() || "unknown-name";
    case "tool":
      return event.tool?.trim() || "unknown-tool";
    case "soul_version":
      return event.soul_version?.trim() || "unknown-soul";
    case "session_id":
      return event.session_id?.trim() || "unknown-session";
    case "trace_id":
      return event.trace_id.trim() || "unknown-trace";
  }
}

function parseNow(value: Date | string | number | undefined): number {
  if (value === undefined) return Date.now();
  const parsed = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new Error("Heartbeat now must be a valid date");
  }
  return parsed;
}

function validateExpectations(expectations: readonly HeartbeatExpectation[]): void {
  const seen = new Set<string>();
  for (const expectation of expectations) {
    if (expectation.key.trim() === "") {
      throw new Error("Heartbeat expectation key must be non-empty");
    }
    if (seen.has(expectation.key)) {
      throw new Error(`Duplicate heartbeat expectation: ${expectation.key}`);
    }
    if (!Number.isFinite(expectation.maxAgeMs) || expectation.maxAgeMs <= 0) {
      throw new Error("Heartbeat maxAgeMs must be a positive number");
    }
    seen.add(expectation.key);
  }
}

function validateLimit(limit: number): void {
  if ((!Number.isFinite(limit) && limit !== Number.POSITIVE_INFINITY) || limit <= 0) {
    throw new Error("Heartbeat limit must be a positive integer");
  }
}
