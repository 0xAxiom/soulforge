import type { ObservationEvent } from "./types.js";

export type HandoffQualityDimension = "route" | "target" | "source" | "session_id" | "trace_id" | "soul_version";

export interface HandoffQualityOptions {
  readonly dimension?: HandoffQualityDimension | undefined;
  readonly limit?: number | undefined;
}

export interface HandoffQualityBucket {
  readonly key: string;
  readonly dimension: HandoffQualityDimension;
  readonly handoff_count: number;
  readonly success_count: number;
  readonly failure_count: number;
  readonly success_rate: number;
  readonly failure_rate: number;
  readonly missing_target_count: number;
  readonly missing_briefing_count: number;
  readonly missing_receipt_count: number;
  readonly malformed_attribute_count: number;
  readonly avg_cost_usd: number | null;
}

export interface HandoffQualityReport {
  readonly dimension: HandoffQualityDimension;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly total_handoff_count: number;
  readonly total_success_count: number;
  readonly total_failure_count: number;
  readonly total_missing_target_count: number;
  readonly total_missing_briefing_count: number;
  readonly total_missing_receipt_count: number;
  readonly total_malformed_attribute_count: number;
  readonly buckets: readonly HandoffQualityBucket[];
}

interface MutableBucket {
  readonly key: string;
  handoff_count: number;
  success_count: number;
  failure_count: number;
  missing_target_count: number;
  missing_briefing_count: number;
  missing_receipt_count: number;
  malformed_attribute_count: number;
  total_cost_usd: number;
  cost_count: number;
}

interface HandoffFields {
  readonly source: string;
  readonly target: string;
  readonly route: string;
  readonly hasBriefing: boolean;
  readonly hasReceipt: boolean;
  readonly missingTarget: boolean;
  readonly malformedCount: number;
}

export function buildHandoffQualityReport(
  events: readonly ObservationEvent[],
  options: HandoffQualityOptions = {}
): HandoffQualityReport {
  const dimension = options.dimension ?? "route";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);

  const buckets = new Map<string, MutableBucket>();
  let totalHandoffCount = 0;
  let totalSuccessCount = 0;
  let totalFailureCount = 0;
  let totalMissingTargetCount = 0;
  let totalMissingBriefingCount = 0;
  let totalMissingReceiptCount = 0;
  let totalMalformedAttributeCount = 0;

  for (const event of events) {
    if (event.kind !== "handoff") continue;

    const fields = extractHandoffFields(event);
    const key = dimensionKey(event, dimension, fields);
    const bucket = buckets.get(key) ?? {
      key,
      handoff_count: 0,
      success_count: 0,
      failure_count: 0,
      missing_target_count: 0,
      missing_briefing_count: 0,
      missing_receipt_count: 0,
      malformed_attribute_count: 0,
      total_cost_usd: 0,
      cost_count: 0
    };

    bucket.handoff_count += 1;
    totalHandoffCount += 1;
    if (event.ok) {
      bucket.success_count += 1;
      totalSuccessCount += 1;
    } else {
      bucket.failure_count += 1;
      totalFailureCount += 1;
    }

    if (fields.missingTarget) {
      bucket.missing_target_count += 1;
      totalMissingTargetCount += 1;
    }
    if (!fields.hasBriefing) {
      bucket.missing_briefing_count += 1;
      totalMissingBriefingCount += 1;
    }
    if (!fields.hasReceipt) {
      bucket.missing_receipt_count += 1;
      totalMissingReceiptCount += 1;
    }
    if (fields.malformedCount > 0) {
      bucket.malformed_attribute_count += fields.malformedCount;
      totalMalformedAttributeCount += fields.malformedCount;
    }

    const cost = parseNonNegativeNumber(event.cost_usd);
    if (cost !== null) {
      bucket.total_cost_usd += cost;
      bucket.cost_count += 1;
    }

    buckets.set(key, bucket);
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension))
    .sort((a, b) => {
      const byFailureRate = b.failure_rate - a.failure_rate;
      if (byFailureRate !== 0) return byFailureRate;
      const byMissingBriefing = b.missing_briefing_count - a.missing_briefing_count;
      if (byMissingBriefing !== 0) return byMissingBriefing;
      const byCount = b.handoff_count - a.handoff_count;
      if (byCount !== 0) return byCount;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    total_handoff_count: totalHandoffCount,
    total_success_count: totalSuccessCount,
    total_failure_count: totalFailureCount,
    total_missing_target_count: totalMissingTargetCount,
    total_missing_briefing_count: totalMissingBriefingCount,
    total_missing_receipt_count: totalMissingReceiptCount,
    total_malformed_attribute_count: totalMalformedAttributeCount,
    buckets: visible
  };
}

export function formatHandoffQualityReport(report: HandoffQualityReport, label = "events"): string {
  const lines = [
    `SoulForge Handoff Quality — ${label}`,
    `Dimension: ${report.dimension}`,
    `Totals: handoffs=${String(report.total_handoff_count)} successes=${String(report.total_success_count)} failures=${String(report.total_failure_count)} missing_targets=${String(report.total_missing_target_count)} missing_briefings=${String(report.total_missing_briefing_count)} missing_receipts=${String(report.total_missing_receipt_count)} malformed_attributes=${String(report.total_malformed_attribute_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No handoff events found.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    const avgCost = bucket.avg_cost_usd === null ? "n/a" : `$${bucket.avg_cost_usd.toFixed(6)}`;
    lines.push(
      `- ${bucket.key}: handoffs=${String(bucket.handoff_count)} success=${percent(bucket.success_rate)} failure=${percent(bucket.failure_rate)} missing_briefings=${String(bucket.missing_briefing_count)} missing_receipts=${String(bucket.missing_receipt_count)} missing_targets=${String(bucket.missing_target_count)} avg_cost=${avgCost}`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function extractHandoffFields(event: ObservationEvent): HandoffFields {
  const source = firstString(event.attributes, ["source_agent", "from_agent", "source", "from"]) ?? (event.name.trim() || "unknown-source");
  const targetValue = firstString(event.attributes, ["target_agent", "to_agent", "specialist", "target", "to"]);
  const target = targetValue ?? (event.tool?.trim() || "unknown-target");
  const hasBriefing = hasNonEmptyString(event.attributes, ["briefing_hash", "briefing_summary", "briefing", "task_brief"]);
  const hasReceipt = hasNonEmptyString(event.attributes, ["handoff_receipt_id", "receipt_id", "response_hash"]);
  const malformedCount = countMalformedStringFields(event.attributes, [
    "source_agent",
    "from_agent",
    "source",
    "from",
    "target_agent",
    "to_agent",
    "specialist",
    "target",
    "to",
    "briefing_hash",
    "briefing_summary",
    "briefing",
    "task_brief",
    "handoff_receipt_id",
    "receipt_id",
    "response_hash"
  ]);
  return {
    source,
    target,
    route: `${source}->${target}`,
    hasBriefing,
    hasReceipt,
    missingTarget: target === "unknown-target",
    malformedCount
  };
}

function firstString(attributes: ObservationEvent["attributes"], keys: readonly string[]): string | null {
  if (attributes === undefined) return null;
  for (const key of keys) {
    const value = attributes[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

function hasNonEmptyString(attributes: ObservationEvent["attributes"], keys: readonly string[]): boolean {
  return firstString(attributes, keys) !== null;
}

function countMalformedStringFields(attributes: ObservationEvent["attributes"], keys: readonly string[]): number {
  if (attributes === undefined) return 0;
  let count = 0;
  for (const key of keys) {
    if (!Object.hasOwn(attributes, key)) continue;
    const value = attributes[key];
    if (value !== undefined && typeof value !== "string") count += 1;
  }
  return count;
}

function dimensionKey(event: ObservationEvent, dimension: HandoffQualityDimension, fields: HandoffFields): string {
  switch (dimension) {
    case "route": return fields.route;
    case "target": return fields.target;
    case "source": return fields.source;
    case "session_id": return event.session_id?.trim() || "unknown-session";
    case "trace_id": return event.trace_id.trim() || "unknown-trace";
    case "soul_version": return event.soul_version?.trim() || "unknown-soul";
  }
}

function freezeBucket(bucket: MutableBucket, dimension: HandoffQualityDimension): HandoffQualityBucket {
  const successRate = bucket.handoff_count === 0 ? 0 : bucket.success_count / bucket.handoff_count;
  const failureRate = bucket.handoff_count === 0 ? 0 : bucket.failure_count / bucket.handoff_count;
  return {
    key: bucket.key,
    dimension,
    handoff_count: bucket.handoff_count,
    success_count: bucket.success_count,
    failure_count: bucket.failure_count,
    success_rate: roundRatio(successRate),
    failure_rate: roundRatio(failureRate),
    missing_target_count: bucket.missing_target_count,
    missing_briefing_count: bucket.missing_briefing_count,
    missing_receipt_count: bucket.missing_receipt_count,
    malformed_attribute_count: bucket.malformed_attribute_count,
    avg_cost_usd: bucket.cost_count === 0 ? null : roundMoney(bucket.total_cost_usd / bucket.cost_count)
  };
}

function parseNonNegativeNumber(value: number | undefined): number | null {
  if (value === undefined) return null;
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

function validateLimit(limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Handoff quality limit must be a positive integer");
  }
}

function roundRatio(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function roundMoney(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}
