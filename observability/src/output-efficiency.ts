import type { JsonValue, ObservationEvent } from "./types.js";

export type OutputEfficiencyDimension = "model" | "upstream" | "session_id" | "trace_id" | "soul_version";

export interface OutputEfficiencyOptions {
  readonly dimension?: OutputEfficiencyDimension | undefined;
  readonly minCostUsd?: number | undefined;
  readonly limit?: number | undefined;
}

export interface OutputEfficiencyBucket {
  readonly key: string;
  readonly dimension: OutputEfficiencyDimension;
  readonly event_count: number;
  readonly output_token_count: number;
  readonly completion_tokens: number;
  readonly reasoning_tokens: number;
  readonly cost_usd: number;
  readonly cost_per_1k_output_tokens: number | null;
  readonly zero_output_paid_call_count: number;
  readonly malformed_token_count: number;
}

export interface OutputEfficiencyReport {
  readonly dimension: OutputEfficiencyDimension;
  readonly event_count: number;
  readonly output_token_count: number;
  readonly cost_usd: number;
  readonly zero_output_paid_call_count: number;
  readonly malformed_token_count: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly OutputEfficiencyBucket[];
}

interface MutableOutputEfficiencyBucket {
  readonly key: string;
  event_count: number;
  completion_tokens: number;
  reasoning_tokens: number;
  cost_usd: number;
  zero_output_paid_call_count: number;
  malformed_token_count: number;
}

interface OutputExtraction {
  readonly completion_tokens: number;
  readonly reasoning_tokens: number;
  readonly malformed_count: number;
}

export function buildOutputEfficiencyReport(
  events: readonly ObservationEvent[],
  options: OutputEfficiencyOptions = {}
): OutputEfficiencyReport {
  const dimension = options.dimension ?? "model";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const minCostUsd = options.minCostUsd ?? 0;
  validateLimit(limit);
  validateMinCost(minCostUsd);

  const buckets = new Map<string, MutableOutputEfficiencyBucket>();
  let eventCount = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let costUsd = 0;
  let zeroOutputPaidCallCount = 0;
  let malformedTokenCount = 0;

  for (const event of events) {
    const tokens = extractOutputTokens(event);
    const eventCost = validCost(event.cost_usd);
    if (!hasOutputEfficiencySignal(event, tokens, eventCost, minCostUsd)) continue;

    const outputTokenCount = tokens.completion_tokens + tokens.reasoning_tokens;
    const zeroOutputPaidCall = eventCost > minCostUsd && outputTokenCount === 0;
    const key = dimensionKey(event, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      event_count: 0,
      completion_tokens: 0,
      reasoning_tokens: 0,
      cost_usd: 0,
      zero_output_paid_call_count: 0,
      malformed_token_count: 0
    };

    bucket.event_count += 1;
    bucket.completion_tokens += tokens.completion_tokens;
    bucket.reasoning_tokens += tokens.reasoning_tokens;
    bucket.cost_usd += eventCost;
    bucket.zero_output_paid_call_count += zeroOutputPaidCall ? 1 : 0;
    bucket.malformed_token_count += tokens.malformed_count;
    buckets.set(key, bucket);

    eventCount += 1;
    completionTokens += tokens.completion_tokens;
    reasoningTokens += tokens.reasoning_tokens;
    costUsd += eventCost;
    zeroOutputPaidCallCount += zeroOutputPaidCall ? 1 : 0;
    malformedTokenCount += tokens.malformed_count;
  }

  const sorted = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension))
    .sort((a, b) => {
      const byZeroOutput = b.zero_output_paid_call_count - a.zero_output_paid_call_count;
      if (byZeroOutput !== 0) return byZeroOutput;
      const aCost = a.cost_per_1k_output_tokens ?? -1;
      const bCost = b.cost_per_1k_output_tokens ?? -1;
      const byEfficiency = bCost - aCost;
      if (byEfficiency !== 0) return byEfficiency;
      const byCost = b.cost_usd - a.cost_usd;
      if (byCost !== 0) return byCost;
      return a.key.localeCompare(b.key);
    });
  const visible = sorted.slice(0, limit);

  return {
    dimension,
    event_count: eventCount,
    output_token_count: completionTokens + reasoningTokens,
    cost_usd: roundMoney(costUsd),
    zero_output_paid_call_count: zeroOutputPaidCallCount,
    malformed_token_count: malformedTokenCount,
    bucket_count: sorted.length,
    omitted_bucket_count: Math.max(0, sorted.length - visible.length),
    buckets: visible
  };
}

export function formatOutputEfficiencyReport(report: OutputEfficiencyReport, label = "output efficiency"): string {
  const lines = [
    `SoulForge Output Efficiency — ${label}`,
    `Dimension: ${report.dimension}`,
    `Events: ${String(report.event_count)}; output_tokens=${String(report.output_token_count)} cost_usd=${formatUsd(report.cost_usd)} zero_output_paid_calls=${String(report.zero_output_paid_call_count)} malformed_tokens=${String(report.malformed_token_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No output efficiency telemetry found.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    const costPer1k = bucket.cost_per_1k_output_tokens === null ? "n/a" : formatUsd(bucket.cost_per_1k_output_tokens);
    lines.push(
      `- ${bucket.key}: events=${String(bucket.event_count)} output_tokens=${String(bucket.output_token_count)} completion=${String(bucket.completion_tokens)} reasoning=${String(bucket.reasoning_tokens)} cost=${formatUsd(bucket.cost_usd)} cost_per_1k_output=${costPer1k} zero_output_paid=${String(bucket.zero_output_paid_call_count)} malformed=${String(bucket.malformed_token_count)}`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function freezeBucket(bucket: MutableOutputEfficiencyBucket, dimension: OutputEfficiencyDimension): OutputEfficiencyBucket {
  const outputTokenCount = bucket.completion_tokens + bucket.reasoning_tokens;
  return {
    key: bucket.key,
    dimension,
    event_count: bucket.event_count,
    output_token_count: outputTokenCount,
    completion_tokens: bucket.completion_tokens,
    reasoning_tokens: bucket.reasoning_tokens,
    cost_usd: roundMoney(bucket.cost_usd),
    cost_per_1k_output_tokens: outputTokenCount > 0 ? roundMoney((bucket.cost_usd / outputTokenCount) * 1_000) : null,
    zero_output_paid_call_count: bucket.zero_output_paid_call_count,
    malformed_token_count: bucket.malformed_token_count
  };
}

function extractOutputTokens(event: ObservationEvent): OutputExtraction {
  const completionTokens = parseIntegerAttribute(event.attributes?.completion_tokens);
  const reasoningTokens = parseIntegerAttribute(event.attributes?.reasoning_tokens);
  let malformedCount = 0;
  for (const value of [event.attributes?.completion_tokens, event.attributes?.reasoning_tokens]) {
    if (value !== undefined && parseIntegerAttribute(value) === undefined) malformedCount += 1;
  }

  return {
    completion_tokens: completionTokens ?? 0,
    reasoning_tokens: reasoningTokens ?? 0,
    malformed_count: malformedCount
  };
}

function hasOutputEfficiencySignal(
  event: ObservationEvent,
  tokens: OutputExtraction,
  costUsd: number,
  minCostUsd: number
): boolean {
  return tokens.completion_tokens > 0 || tokens.reasoning_tokens > 0 || tokens.malformed_count > 0 || costUsd > minCostUsd || stringAttribute(event, "model") !== undefined || event.upstream !== undefined;
}

function dimensionKey(event: ObservationEvent, dimension: OutputEfficiencyDimension): string {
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

function parseIntegerAttribute(value: JsonValue | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) return undefined;
  return value;
}

function validCost(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return 0;
  return value;
}

function validateLimit(limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Output efficiency limit must be a positive integer");
  }
}

function validateMinCost(value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error("Output efficiency minimum cost must be a non-negative number");
  }
}

function roundMoney(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function formatUsd(value: number): string {
  return `$${value.toFixed(6)}`;
}
