import type { JsonValue, ObservationEvent } from "./types.js";

export type ModelStopReasonDimension = "model" | "upstream" | "session_id" | "trace_id" | "soul_version";

export interface ModelStopReasonOptions {
  readonly dimension?: ModelStopReasonDimension | undefined;
  readonly limit?: number | undefined;
}

export interface StopReasonCount {
  readonly reason: string;
  readonly count: number;
}

export interface ModelStopReasonBucket {
  readonly key: string;
  readonly dimension: ModelStopReasonDimension;
  readonly event_count: number;
  readonly known_stop_count: number;
  readonly unknown_stop_count: number;
  readonly truncation_risk_count: number;
  readonly content_filter_count: number;
  readonly tool_call_stop_count: number;
  readonly completion_tokens: number;
  readonly max_output_tokens: number;
  readonly malformed_field_count: number;
  readonly reasons: readonly StopReasonCount[];
}

export interface ModelStopReasonReport {
  readonly dimension: ModelStopReasonDimension;
  readonly event_count: number;
  readonly known_stop_count: number;
  readonly unknown_stop_count: number;
  readonly truncation_risk_count: number;
  readonly content_filter_count: number;
  readonly tool_call_stop_count: number;
  readonly completion_tokens: number;
  readonly max_output_tokens: number;
  readonly malformed_field_count: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly ModelStopReasonBucket[];
}

interface MutableStopReasonBucket {
  readonly key: string;
  event_count: number;
  known_stop_count: number;
  unknown_stop_count: number;
  truncation_risk_count: number;
  content_filter_count: number;
  tool_call_stop_count: number;
  completion_tokens: number;
  max_output_tokens: number;
  malformed_field_count: number;
  reasons: Map<string, number>;
}

interface StopExtraction {
  readonly reason: string;
  readonly has_known_reason: boolean;
  readonly completion_tokens: number;
  readonly max_output_tokens: number;
  readonly malformed_count: number;
}

const STOP_REASON_FIELDS = ["finish_reason", "stop_reason", "response_finish_reason"] as const;
const TOKEN_FIELDS = ["completion_tokens", "max_output_tokens"] as const;

type TokenField = typeof TOKEN_FIELDS[number];

export function buildModelStopReasonReport(
  events: readonly ObservationEvent[],
  options: ModelStopReasonOptions = {}
): ModelStopReasonReport {
  const dimension = options.dimension ?? "model";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);

  const buckets = new Map<string, MutableStopReasonBucket>();
  let eventCount = 0;
  let knownStopCount = 0;
  let unknownStopCount = 0;
  let truncationRiskCount = 0;
  let contentFilterCount = 0;
  let toolCallStopCount = 0;
  let completionTokens = 0;
  let maxOutputTokens = 0;
  let malformedFieldCount = 0;

  for (const event of events) {
    const stop = extractStop(event);
    if (!hasStopSignal(event, stop)) continue;

    const truncationRisk = isTruncationRisk(stop);
    const contentFilter = isContentFilter(stop.reason);
    const toolCallStop = isToolCallStop(stop.reason);
    const key = dimensionKey(event, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      event_count: 0,
      known_stop_count: 0,
      unknown_stop_count: 0,
      truncation_risk_count: 0,
      content_filter_count: 0,
      tool_call_stop_count: 0,
      completion_tokens: 0,
      max_output_tokens: 0,
      malformed_field_count: 0,
      reasons: new Map<string, number>()
    };

    bucket.event_count += 1;
    bucket.known_stop_count += stop.has_known_reason ? 1 : 0;
    bucket.unknown_stop_count += stop.has_known_reason ? 0 : 1;
    bucket.truncation_risk_count += truncationRisk ? 1 : 0;
    bucket.content_filter_count += contentFilter ? 1 : 0;
    bucket.tool_call_stop_count += toolCallStop ? 1 : 0;
    bucket.completion_tokens += stop.completion_tokens;
    bucket.max_output_tokens += stop.max_output_tokens;
    bucket.malformed_field_count += stop.malformed_count;
    bucket.reasons.set(stop.reason, (bucket.reasons.get(stop.reason) ?? 0) + 1);
    buckets.set(key, bucket);

    eventCount += 1;
    knownStopCount += stop.has_known_reason ? 1 : 0;
    unknownStopCount += stop.has_known_reason ? 0 : 1;
    truncationRiskCount += truncationRisk ? 1 : 0;
    contentFilterCount += contentFilter ? 1 : 0;
    toolCallStopCount += toolCallStop ? 1 : 0;
    completionTokens += stop.completion_tokens;
    maxOutputTokens += stop.max_output_tokens;
    malformedFieldCount += stop.malformed_count;
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension))
    .sort((a, b) => {
      const byTruncation = b.truncation_risk_count - a.truncation_risk_count;
      if (byTruncation !== 0) return byTruncation;
      const byContentFilter = b.content_filter_count - a.content_filter_count;
      if (byContentFilter !== 0) return byContentFilter;
      const byUnknown = b.unknown_stop_count - a.unknown_stop_count;
      if (byUnknown !== 0) return byUnknown;
      const byEvents = b.event_count - a.event_count;
      if (byEvents !== 0) return byEvents;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    event_count: eventCount,
    known_stop_count: knownStopCount,
    unknown_stop_count: unknownStopCount,
    truncation_risk_count: truncationRiskCount,
    content_filter_count: contentFilterCount,
    tool_call_stop_count: toolCallStopCount,
    completion_tokens: completionTokens,
    max_output_tokens: maxOutputTokens,
    malformed_field_count: malformedFieldCount,
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    buckets: visible
  };
}

export function formatModelStopReasonReport(report: ModelStopReasonReport, label = "model stop reasons"): string {
  const lines = [
    `SoulForge Model Stop Reasons — ${label}`,
    `Dimension: ${report.dimension}`,
    `Events: ${String(report.event_count)}; known=${String(report.known_stop_count)} unknown=${String(report.unknown_stop_count)} truncation_risk=${String(report.truncation_risk_count)} content_filter=${String(report.content_filter_count)} tool_call_stop=${String(report.tool_call_stop_count)} completion_tokens=${String(report.completion_tokens)} max_output_tokens=${String(report.max_output_tokens)} malformed_fields=${String(report.malformed_field_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No model stop-reason telemetry found.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    const reasons = bucket.reasons.map((entry) => `${entry.reason}:${String(entry.count)}`).join(", ");
    lines.push(
      `- ${bucket.key}: events=${String(bucket.event_count)} known=${String(bucket.known_stop_count)} unknown=${String(bucket.unknown_stop_count)} truncation_risk=${String(bucket.truncation_risk_count)} content_filter=${String(bucket.content_filter_count)} tool_call_stop=${String(bucket.tool_call_stop_count)} completion_tokens=${String(bucket.completion_tokens)} max_output_tokens=${String(bucket.max_output_tokens)} malformed=${String(bucket.malformed_field_count)} reasons=[${reasons}]`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function freezeBucket(bucket: MutableStopReasonBucket, dimension: ModelStopReasonDimension): ModelStopReasonBucket {
  return {
    key: bucket.key,
    dimension,
    event_count: bucket.event_count,
    known_stop_count: bucket.known_stop_count,
    unknown_stop_count: bucket.unknown_stop_count,
    truncation_risk_count: bucket.truncation_risk_count,
    content_filter_count: bucket.content_filter_count,
    tool_call_stop_count: bucket.tool_call_stop_count,
    completion_tokens: bucket.completion_tokens,
    max_output_tokens: bucket.max_output_tokens,
    malformed_field_count: bucket.malformed_field_count,
    reasons: [...bucket.reasons.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => {
        const byCount = b.count - a.count;
        if (byCount !== 0) return byCount;
        return a.reason.localeCompare(b.reason);
      })
  };
}

function extractStop(event: ObservationEvent): StopExtraction {
  const reason = stopReason(event);
  const tokens = extractTokens(event);
  return {
    reason: reason ?? "unknown-stop",
    has_known_reason: reason !== undefined,
    completion_tokens: tokens.completion_tokens,
    max_output_tokens: tokens.max_output_tokens,
    malformed_count: tokens.malformed_count + malformedStopFieldCount(event)
  };
}

function stopReason(event: ObservationEvent): string | undefined {
  for (const field of STOP_REASON_FIELDS) {
    const value = stringAttribute(event, field);
    if (value !== undefined) return normalizeReason(value);
  }
  return undefined;
}

function malformedStopFieldCount(event: ObservationEvent): number {
  let count = 0;
  for (const field of STOP_REASON_FIELDS) {
    const value = event.attributes?.[field];
    if (value !== undefined && typeof value !== "string") count += 1;
  }
  return count;
}

function extractTokens(event: ObservationEvent): Record<TokenField, number> & { readonly malformed_count: number } {
  let malformedCount = 0;
  const values: Record<TokenField, number> = {
    completion_tokens: 0,
    max_output_tokens: 0
  };

  for (const field of TOKEN_FIELDS) {
    const value = event.attributes?.[field];
    const parsed = parseTokenValue(value);
    if (parsed === undefined) {
      if (value !== undefined) malformedCount += 1;
      continue;
    }
    values[field] = parsed;
  }

  return { ...values, malformed_count: malformedCount };
}

function hasStopSignal(event: ObservationEvent, stop: StopExtraction): boolean {
  return stop.has_known_reason || stop.completion_tokens > 0 || stop.max_output_tokens > 0 || stop.malformed_count > 0 || stringAttribute(event, "model") !== undefined || event.upstream !== undefined;
}

function isTruncationRisk(stop: StopExtraction): boolean {
  return stop.reason === "length" || stop.reason === "max_tokens" || (stop.max_output_tokens > 0 && stop.completion_tokens >= stop.max_output_tokens);
}

function isContentFilter(reason: string): boolean {
  return reason === "content_filter" || reason === "safety" || reason === "blocked";
}

function isToolCallStop(reason: string): boolean {
  return reason === "tool_calls" || reason === "function_call" || reason === "tool_use";
}

function dimensionKey(event: ObservationEvent, dimension: ModelStopReasonDimension): string {
  switch (dimension) {
    case "model": return stringAttribute(event, "model") ?? "unknown-model";
    case "upstream": return upstreamKey(event);
    case "session_id": return event.session_id?.trim() || "unknown-session";
    case "trace_id": return event.trace_id.trim() || "unknown-trace";
    case "soul_version": return event.soul_version?.trim() || "unknown-soul";
  }
}

function upstreamKey(event: ObservationEvent): string {
  const upstream = event.upstream?.trim();
  if (upstream !== undefined && upstream.length > 0) return upstream;
  return stringAttribute(event, "provider") ?? "unknown-upstream";
}

function stringAttribute(event: ObservationEvent, key: string): string | undefined {
  const value = event.attributes?.[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeReason(value: string): string {
  return value.trim().toLowerCase().replaceAll(/[\s-]+/gu, "_");
}

function parseTokenValue(value: JsonValue | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) return undefined;
  return value;
}

function validateLimit(limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Model stop-reason limit must be a positive integer");
  }
}
