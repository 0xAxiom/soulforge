import type { ObservationEvent } from "./types.js";

export type ModelFallbackDimension = "from_model" | "to_model" | "route" | "upstream" | "session_id" | "trace_id" | "soul_version";

export interface ModelFallbackOptions {
  readonly dimension?: ModelFallbackDimension | undefined;
  readonly limit?: number | undefined;
}

export interface FallbackReasonCount {
  readonly reason: string;
  readonly count: number;
}

export interface ModelFallbackBucket {
  readonly key: string;
  readonly dimension: ModelFallbackDimension;
  readonly fallback_count: number;
  readonly succeeded_count: number;
  readonly failed_count: number;
  readonly success_rate: number;
  readonly failure_rate: number;
  readonly unknown_reason_count: number;
  readonly malformed_field_count: number;
  readonly cost_usd: number;
  readonly avg_cost_usd: number;
  readonly reasons: readonly FallbackReasonCount[];
}

export interface ModelFallbackReport {
  readonly dimension: ModelFallbackDimension;
  readonly fallback_count: number;
  readonly succeeded_count: number;
  readonly failed_count: number;
  readonly success_rate: number;
  readonly failure_rate: number;
  readonly unknown_reason_count: number;
  readonly malformed_field_count: number;
  readonly cost_usd: number;
  readonly avg_cost_usd: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly ModelFallbackBucket[];
}

interface MutableFallbackBucket {
  readonly key: string;
  fallback_count: number;
  succeeded_count: number;
  failed_count: number;
  unknown_reason_count: number;
  malformed_field_count: number;
  cost_usd: number;
  reasons: Map<string, number>;
}

interface FallbackExtraction {
  readonly from_model: string;
  readonly to_model: string;
  readonly reason: string;
  readonly has_known_reason: boolean;
  readonly malformed_count: number;
}

const FALLBACK_FROM_FIELDS = ["fallback_from", "previous_model", "primary_model"] as const;
const FALLBACK_TO_FIELDS = ["fallback_to", "model", "selected_model"] as const;
const FALLBACK_REASON_FIELDS = ["fallback_reason", "reason", "error_class"] as const;

export function buildModelFallbackReport(
  events: readonly ObservationEvent[],
  options: ModelFallbackOptions = {}
): ModelFallbackReport {
  const dimension = options.dimension ?? "from_model";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);

  const buckets = new Map<string, MutableFallbackBucket>();
  let fallbackCount = 0;
  let succeededCount = 0;
  let failedCount = 0;
  let unknownReasonCount = 0;
  let malformedFieldCount = 0;
  let costUsd = 0;

  for (const event of events) {
    const fallback = extractFallback(event);
    if (fallback === undefined) continue;

    const key = dimensionKey(event, fallback, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      fallback_count: 0,
      succeeded_count: 0,
      failed_count: 0,
      unknown_reason_count: 0,
      malformed_field_count: 0,
      cost_usd: 0,
      reasons: new Map<string, number>()
    };

    const eventCost = parseCost(event.cost_usd);
    bucket.fallback_count += 1;
    bucket.succeeded_count += event.ok ? 1 : 0;
    bucket.failed_count += event.ok ? 0 : 1;
    bucket.unknown_reason_count += fallback.has_known_reason ? 0 : 1;
    bucket.malformed_field_count += fallback.malformed_count;
    bucket.cost_usd += eventCost;
    bucket.reasons.set(fallback.reason, (bucket.reasons.get(fallback.reason) ?? 0) + 1);
    buckets.set(key, bucket);

    fallbackCount += 1;
    succeededCount += event.ok ? 1 : 0;
    failedCount += event.ok ? 0 : 1;
    unknownReasonCount += fallback.has_known_reason ? 0 : 1;
    malformedFieldCount += fallback.malformed_count;
    costUsd += eventCost;
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension))
    .sort((a, b) => {
      const byFailures = b.failed_count - a.failed_count;
      if (byFailures !== 0) return byFailures;
      const byFallbacks = b.fallback_count - a.fallback_count;
      if (byFallbacks !== 0) return byFallbacks;
      const byCost = b.cost_usd - a.cost_usd;
      if (byCost !== 0) return byCost;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    fallback_count: fallbackCount,
    succeeded_count: succeededCount,
    failed_count: failedCount,
    success_rate: ratio(succeededCount, fallbackCount),
    failure_rate: ratio(failedCount, fallbackCount),
    unknown_reason_count: unknownReasonCount,
    malformed_field_count: malformedFieldCount,
    cost_usd: costUsd,
    avg_cost_usd: ratio(costUsd, fallbackCount),
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    buckets: visible
  };
}

export function formatModelFallbackReport(report: ModelFallbackReport, label = "model fallbacks"): string {
  const lines = [
    `SoulForge Model Fallbacks — ${label}`,
    `Dimension: ${report.dimension}`,
    `Fallbacks: ${String(report.fallback_count)}; succeeded=${String(report.succeeded_count)} failed=${String(report.failed_count)} success_rate=${formatRate(report.success_rate)} failure_rate=${formatRate(report.failure_rate)} unknown_reason=${String(report.unknown_reason_count)} malformed_fields=${String(report.malformed_field_count)} cost_usd=${report.cost_usd.toFixed(6)} avg_cost_usd=${report.avg_cost_usd.toFixed(6)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No model fallback telemetry found.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    const reasons = bucket.reasons.map((entry) => `${entry.reason}:${String(entry.count)}`).join(", ");
    lines.push(
      `- ${bucket.key}: fallbacks=${String(bucket.fallback_count)} succeeded=${String(bucket.succeeded_count)} failed=${String(bucket.failed_count)} success_rate=${formatRate(bucket.success_rate)} failure_rate=${formatRate(bucket.failure_rate)} unknown_reason=${String(bucket.unknown_reason_count)} malformed=${String(bucket.malformed_field_count)} cost_usd=${bucket.cost_usd.toFixed(6)} avg_cost_usd=${bucket.avg_cost_usd.toFixed(6)} reasons=[${reasons}]`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function extractFallback(event: ObservationEvent): FallbackExtraction | undefined {
  const malformedCount = malformedFieldCount(event);
  const fromModel = firstStringAttribute(event, FALLBACK_FROM_FIELDS);
  const hasFallbackSignal = fromModel !== undefined || firstPresentAttribute(event, ["fallback_to", "selected_model", "fallback_reason"] as const);
  if (!hasFallbackSignal) {
    return malformedCount > 0 && event.name.includes("fallback") ? {
      from_model: "unknown-from-model",
      to_model: "unknown-to-model",
      reason: "unknown-reason",
      has_known_reason: false,
      malformed_count: malformedCount
    } : undefined;
  }

  const reason = firstStringAttribute(event, FALLBACK_REASON_FIELDS);
  return {
    from_model: fromModel ?? "unknown-from-model",
    to_model: firstStringAttribute(event, FALLBACK_TO_FIELDS) ?? "unknown-to-model",
    reason: reason ?? "unknown-reason",
    has_known_reason: reason !== undefined,
    malformed_count: malformedCount
  };
}

function freezeBucket(bucket: MutableFallbackBucket, dimension: ModelFallbackDimension): ModelFallbackBucket {
  return {
    key: bucket.key,
    dimension,
    fallback_count: bucket.fallback_count,
    succeeded_count: bucket.succeeded_count,
    failed_count: bucket.failed_count,
    success_rate: ratio(bucket.succeeded_count, bucket.fallback_count),
    failure_rate: ratio(bucket.failed_count, bucket.fallback_count),
    unknown_reason_count: bucket.unknown_reason_count,
    malformed_field_count: bucket.malformed_field_count,
    cost_usd: bucket.cost_usd,
    avg_cost_usd: ratio(bucket.cost_usd, bucket.fallback_count),
    reasons: [...bucket.reasons.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => {
        const byCount = b.count - a.count;
        if (byCount !== 0) return byCount;
        return a.reason.localeCompare(b.reason);
      })
  };
}

function dimensionKey(event: ObservationEvent, fallback: FallbackExtraction, dimension: ModelFallbackDimension): string {
  switch (dimension) {
    case "from_model": return fallback.from_model;
    case "to_model": return fallback.to_model;
    case "route": return `${fallback.from_model}->${fallback.to_model}`;
    case "upstream": return event.upstream?.trim() || (firstStringAttribute(event, ["provider", "upstream"] as const) ?? "unknown-upstream");
    case "session_id": return event.session_id?.trim() || "unknown-session";
    case "trace_id": return event.trace_id.trim() || "unknown-trace";
    case "soul_version": return event.soul_version?.trim() || "unknown-soul";
  }
}

function firstStringAttribute(event: ObservationEvent, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = event.attributes?.[key];
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed.length > 0) return normalizeValue(trimmed);
  }
  return undefined;
}

function firstPresentAttribute(event: ObservationEvent, keys: readonly string[]): boolean {
  return keys.some((key) => event.attributes?.[key] !== undefined);
}

function malformedFieldCount(event: ObservationEvent): number {
  let count = 0;
  for (const key of [...FALLBACK_FROM_FIELDS, ...FALLBACK_TO_FIELDS, ...FALLBACK_REASON_FIELDS]) {
    const value = event.attributes?.[key];
    if (value !== undefined && typeof value !== "string") count += 1;
  }
  return count;
}

function normalizeValue(value: string): string {
  return value.toLowerCase().replaceAll(/[\s]+/gu, "-");
}

function parseCost(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function ratio(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return numerator / denominator;
}

function formatRate(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function validateLimit(limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Model fallback limit must be a positive integer");
  }
}
