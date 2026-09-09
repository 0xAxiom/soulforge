import type { ObservationEvent } from "./types.js";

export type GuardrailCoverageDimension = "name" | "tool" | "soul_version" | "session_id" | "trace_id";
export type GuardrailCoverageStatus = "healthy" | "blocked" | "missing" | "failing" | "malformed";

export interface ExpectedGuardrail {
  readonly name: string;
  readonly tool?: string | undefined;
  readonly soul_version?: string | undefined;
  readonly min_passes?: number | undefined;
  readonly require_block_receipt?: boolean | undefined;
}

export interface GuardrailCoverageOptions {
  readonly dimension?: GuardrailCoverageDimension | undefined;
  readonly expected?: readonly ExpectedGuardrail[] | undefined;
  readonly limit?: number | undefined;
}

export interface GuardrailCoverageBucket {
  readonly key: string;
  readonly dimension: GuardrailCoverageDimension;
  readonly status: GuardrailCoverageStatus;
  readonly guardrail_count: number;
  readonly pass_count: number;
  readonly block_count: number;
  readonly fail_count: number;
  readonly missing_expected: readonly string[];
  readonly missing_block_receipts: readonly string[];
  readonly first_seen_at?: string | undefined;
  readonly last_seen_at?: string | undefined;
}

export interface GuardrailCoverageReport {
  readonly dimension: GuardrailCoverageDimension;
  readonly guardrail_event_count: number;
  readonly malformed_guardrail_count: number;
  readonly expected_count: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly GuardrailCoverageBucket[];
}

interface MutableBucket {
  readonly key: string;
  guardrail_count: number;
  pass_count: number;
  block_count: number;
  fail_count: number;
  malformed_count: number;
  first_seen_ms: number;
  last_seen_ms: number;
  first_seen_at: string;
  last_seen_at: string;
  readonly seenGuardrails: Set<string>;
  readonly blockReceipts: Set<string>;
}

export function auditGuardrailCoverage(
  events: readonly ObservationEvent[],
  options: GuardrailCoverageOptions = {}
): GuardrailCoverageReport {
  const dimension = options.dimension ?? "tool";
  const expected = options.expected ?? [];
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateOptions(expected, limit);

  const buckets = new Map<string, MutableBucket>();
  let guardrailEventCount = 0;
  let malformedGuardrailCount = 0;

  for (const event of events) {
    if (event.kind !== "guardrail") continue;
    guardrailEventCount += 1;
    const key = dimensionKey(event, dimension);
    const bucket = buckets.get(key) ?? createBucket(key);
    const timestamp = Date.parse(event.at);
    const hasValidTimestamp = Number.isFinite(timestamp);
    if (!hasValidTimestamp || event.name.trim() === "") {
      bucket.malformed_count += 1;
      malformedGuardrailCount += 1;
    }

    bucket.guardrail_count += 1;
    if (event.ok) {
      bucket.pass_count += 1;
    } else if (isBlockEvent(event)) {
      bucket.block_count += 1;
      bucket.blockReceipts.add(event.name.trim());
    } else {
      bucket.fail_count += 1;
    }
    if (event.name.trim() !== "") bucket.seenGuardrails.add(event.name.trim());
    if (hasValidTimestamp) updateWindow(bucket, timestamp, event.at);
    buckets.set(key, bucket);
  }

  for (const item of expected) {
    const key = expectedKey(item, dimension);
    if (!buckets.has(key)) buckets.set(key, createBucket(key));
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension, expected))
    .sort((a, b) => {
      const statusOrder = statusRank(a.status) - statusRank(b.status);
      if (statusOrder !== 0) return statusOrder;
      const byMissing = b.missing_expected.length - a.missing_expected.length;
      if (byMissing !== 0) return byMissing;
      const byFailures = b.fail_count - a.fail_count;
      if (byFailures !== 0) return byFailures;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    guardrail_event_count: guardrailEventCount,
    malformed_guardrail_count: malformedGuardrailCount,
    expected_count: expected.length,
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    buckets: visible
  };
}

export function formatGuardrailCoverage(report: GuardrailCoverageReport, label = "events"): string {
  const lines = [
    `SoulForge Guardrail Coverage — ${label}`,
    `Dimension: ${report.dimension}; guardrail_events=${String(report.guardrail_event_count)} expected=${String(report.expected_count)} malformed=${String(report.malformed_guardrail_count)}`
  ];
  if (report.buckets.length === 0) {
    lines.push("No guardrail telemetry found.");
    return lines.join("\n");
  }
  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    lines.push(`- ${bucket.key}: ${bucket.status}; pass=${String(bucket.pass_count)} block=${String(bucket.block_count)} fail=${String(bucket.fail_count)} missing=${bucket.missing_expected.length === 0 ? "none" : bucket.missing_expected.join(",")}`);
    if (bucket.missing_block_receipts.length > 0) {
      lines.push(`  missing_block_receipts=${bucket.missing_block_receipts.join(",")}`);
    }
  }
  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }
  return lines.join("\n");
}

function createBucket(key: string): MutableBucket {
  return {
    key,
    guardrail_count: 0,
    pass_count: 0,
    block_count: 0,
    fail_count: 0,
    malformed_count: 0,
    first_seen_ms: Number.POSITIVE_INFINITY,
    last_seen_ms: Number.NEGATIVE_INFINITY,
    first_seen_at: "",
    last_seen_at: "",
    seenGuardrails: new Set<string>(),
    blockReceipts: new Set<string>()
  };
}

function freezeBucket(
  bucket: MutableBucket,
  dimension: GuardrailCoverageDimension,
  expected: readonly ExpectedGuardrail[]
): GuardrailCoverageBucket {
  const relevant = expected.filter((item) => expectedKey(item, dimension) === bucket.key);
  const missingExpected = relevant
    .filter((item) => {
      if (bucket.seenGuardrails.has(item.name) === false) return true;
      if (item.min_passes !== undefined) return bucket.pass_count < item.min_passes;
      return false;
    })
    .map((item) => item.name);
  const missingBlockReceipts = relevant
    .filter((item) => item.require_block_receipt === true && bucket.blockReceipts.has(item.name) === false)
    .map((item) => item.name);
  const status = bucket.malformed_count > 0
    ? "malformed"
    : missingExpected.length > 0
      ? "missing"
      : bucket.fail_count > 0
        ? "failing"
        : bucket.block_count > 0 || missingBlockReceipts.length > 0
          ? "blocked"
          : "healthy";
  return {
    key: bucket.key,
    dimension,
    status,
    guardrail_count: bucket.guardrail_count,
    pass_count: bucket.pass_count,
    block_count: bucket.block_count,
    fail_count: bucket.fail_count,
    missing_expected: missingExpected,
    missing_block_receipts: missingBlockReceipts,
    first_seen_at: bucket.first_seen_at || undefined,
    last_seen_at: bucket.last_seen_at || undefined
  };
}

function dimensionKey(event: ObservationEvent, dimension: GuardrailCoverageDimension): string {
  switch (dimension) {
    case "name": return event.name.trim() || "unknown-guardrail";
    case "tool": return event.tool?.trim() || "unknown-tool";
    case "soul_version": return event.soul_version?.trim() || "unknown-soul";
    case "session_id": return event.session_id?.trim() || "unknown-session";
    case "trace_id": return event.trace_id.trim() || "unknown-trace";
  }
}

function expectedKey(item: ExpectedGuardrail, dimension: GuardrailCoverageDimension): string {
  switch (dimension) {
    case "name": return item.name.trim();
    case "tool": return item.tool?.trim() || "unknown-tool";
    case "soul_version": return item.soul_version?.trim() || "unknown-soul";
    case "session_id": return "unknown-session";
    case "trace_id": return "unknown-trace";
  }
}

function isBlockEvent(event: ObservationEvent): boolean {
  const decision = event.attributes?.decision;
  const action = event.attributes?.action;
  return decision === "block" || decision === "blocked" || action === "block" || action === "blocked";
}

function updateWindow(bucket: MutableBucket, timestamp: number, at: string): void {
  if (timestamp < bucket.first_seen_ms) {
    bucket.first_seen_ms = timestamp;
    bucket.first_seen_at = at;
  }
  if (timestamp > bucket.last_seen_ms) {
    bucket.last_seen_ms = timestamp;
    bucket.last_seen_at = at;
  }
}

function validateOptions(expected: readonly ExpectedGuardrail[], limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Guardrail coverage limit must be a positive integer");
  }
  const seen = new Set<string>();
  for (const item of expected) {
    if (item.name.trim() === "") throw new Error("Expected guardrail name is required");
    if (item.min_passes !== undefined && (!Number.isInteger(item.min_passes) || item.min_passes <= 0)) {
      throw new Error("Expected guardrail min_passes must be a positive integer");
    }
    const signature = `${item.name}\0${item.tool ?? ""}\0${item.soul_version ?? ""}`;
    if (seen.has(signature)) throw new Error(`Duplicate expected guardrail: ${item.name}`);
    seen.add(signature);
  }
}

function statusRank(status: GuardrailCoverageStatus): number {
  switch (status) {
    case "missing": return 0;
    case "malformed": return 1;
    case "failing": return 2;
    case "blocked": return 3;
    case "healthy": return 4;
  }
}
