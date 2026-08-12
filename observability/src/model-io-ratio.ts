import type { JsonValue, ObservationEvent } from "./types.js";

export type ModelIORatioDimension = "model" | "upstream" | "session_id" | "trace_id" | "soul_version";

export interface ModelIORatioOptions {
  readonly dimension?: ModelIORatioDimension | undefined;
  readonly lowOutputToInputRatio?: number | undefined;
  readonly minCostUsd?: number | undefined;
  readonly limit?: number | undefined;
}

export interface ModelIORatioBucket {
  readonly key: string;
  readonly dimension: ModelIORatioDimension;
  readonly event_count: number;
  readonly prompt_tokens: number;
  readonly cached_input_tokens: number;
  readonly uncached_input_tokens: number;
  readonly completion_tokens: number;
  readonly reasoning_tokens: number;
  readonly output_tokens: number;
  readonly cost_usd: number;
  readonly output_to_input_ratio: number | null;
  readonly uncached_output_to_input_ratio: number | null;
  readonly low_output_event_count: number;
  readonly paid_input_only_event_count: number;
  readonly malformed_token_count: number;
  readonly over_cached_event_count: number;
}

export interface ModelIORatioReport {
  readonly dimension: ModelIORatioDimension;
  readonly event_count: number;
  readonly prompt_tokens: number;
  readonly cached_input_tokens: number;
  readonly uncached_input_tokens: number;
  readonly completion_tokens: number;
  readonly reasoning_tokens: number;
  readonly output_tokens: number;
  readonly cost_usd: number;
  readonly output_to_input_ratio: number | null;
  readonly uncached_output_to_input_ratio: number | null;
  readonly low_output_event_count: number;
  readonly paid_input_only_event_count: number;
  readonly malformed_token_count: number;
  readonly over_cached_event_count: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly ModelIORatioBucket[];
}

interface MutableIORatioBucket {
  readonly key: string;
  event_count: number;
  prompt_tokens: number;
  cached_input_tokens: number;
  completion_tokens: number;
  reasoning_tokens: number;
  cost_usd: number;
  low_output_event_count: number;
  paid_input_only_event_count: number;
  malformed_token_count: number;
  over_cached_event_count: number;
}

interface TokenExtraction {
  readonly prompt_tokens: number;
  readonly cached_input_tokens: number;
  readonly completion_tokens: number;
  readonly reasoning_tokens: number;
  readonly malformed_count: number;
}

const TOKEN_FIELDS = ["prompt_tokens", "cached_input_tokens", "completion_tokens", "reasoning_tokens"] as const;
type TokenField = typeof TOKEN_FIELDS[number];

export function buildModelIORatioReport(
  events: readonly ObservationEvent[],
  options: ModelIORatioOptions = {}
): ModelIORatioReport {
  const dimension = options.dimension ?? "model";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const lowOutputToInputRatio = options.lowOutputToInputRatio ?? 0.05;
  const minCostUsd = options.minCostUsd ?? 0;
  validateLimit(limit);
  validateRatio(lowOutputToInputRatio);
  validateMinCost(minCostUsd);

  const buckets = new Map<string, MutableIORatioBucket>();
  let eventCount = 0;
  let promptTokens = 0;
  let cachedInputTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let costUsd = 0;
  let lowOutputEventCount = 0;
  let paidInputOnlyEventCount = 0;
  let malformedTokenCount = 0;
  let overCachedEventCount = 0;

  for (const event of events) {
    const tokens = extractTokens(event);
    const eventCost = validCost(event.cost_usd);
    if (!hasIOSignal(event, tokens, eventCost, minCostUsd)) continue;

    const inputTokens = tokens.prompt_tokens;
    const outputTokens = tokens.completion_tokens + tokens.reasoning_tokens;
    const lowOutput = inputTokens > 0 && outputTokens / inputTokens < lowOutputToInputRatio;
    const paidInputOnly = eventCost > minCostUsd && inputTokens > 0 && outputTokens === 0;
    const overCached = tokens.cached_input_tokens > tokens.prompt_tokens && tokens.prompt_tokens > 0;
    const key = dimensionKey(event, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      event_count: 0,
      prompt_tokens: 0,
      cached_input_tokens: 0,
      completion_tokens: 0,
      reasoning_tokens: 0,
      cost_usd: 0,
      low_output_event_count: 0,
      paid_input_only_event_count: 0,
      malformed_token_count: 0,
      over_cached_event_count: 0
    };

    bucket.event_count += 1;
    bucket.prompt_tokens += tokens.prompt_tokens;
    bucket.cached_input_tokens += tokens.cached_input_tokens;
    bucket.completion_tokens += tokens.completion_tokens;
    bucket.reasoning_tokens += tokens.reasoning_tokens;
    bucket.cost_usd += eventCost;
    bucket.low_output_event_count += lowOutput ? 1 : 0;
    bucket.paid_input_only_event_count += paidInputOnly ? 1 : 0;
    bucket.malformed_token_count += tokens.malformed_count;
    bucket.over_cached_event_count += overCached ? 1 : 0;
    buckets.set(key, bucket);

    eventCount += 1;
    promptTokens += tokens.prompt_tokens;
    cachedInputTokens += tokens.cached_input_tokens;
    completionTokens += tokens.completion_tokens;
    reasoningTokens += tokens.reasoning_tokens;
    costUsd += eventCost;
    lowOutputEventCount += lowOutput ? 1 : 0;
    paidInputOnlyEventCount += paidInputOnly ? 1 : 0;
    malformedTokenCount += tokens.malformed_count;
    overCachedEventCount += overCached ? 1 : 0;
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension))
    .sort((a, b) => {
      const byPaidInputOnly = b.paid_input_only_event_count - a.paid_input_only_event_count;
      if (byPaidInputOnly !== 0) return byPaidInputOnly;
      const byLowOutput = b.low_output_event_count - a.low_output_event_count;
      if (byLowOutput !== 0) return byLowOutput;
      const aRatio = a.output_to_input_ratio ?? Number.POSITIVE_INFINITY;
      const bRatio = b.output_to_input_ratio ?? Number.POSITIVE_INFINITY;
      const byRatio = aRatio - bRatio;
      if (byRatio !== 0) return byRatio;
      const byCost = b.cost_usd - a.cost_usd;
      if (byCost !== 0) return byCost;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);
  const outputTokens = completionTokens + reasoningTokens;

  return {
    dimension,
    event_count: eventCount,
    prompt_tokens: promptTokens,
    cached_input_tokens: cachedInputTokens,
    uncached_input_tokens: uncachedInputTokens(promptTokens, cachedInputTokens),
    completion_tokens: completionTokens,
    reasoning_tokens: reasoningTokens,
    output_tokens: outputTokens,
    cost_usd: roundMoney(costUsd),
    output_to_input_ratio: ratio(outputTokens, promptTokens),
    uncached_output_to_input_ratio: ratio(outputTokens, uncachedInputTokens(promptTokens, cachedInputTokens)),
    low_output_event_count: lowOutputEventCount,
    paid_input_only_event_count: paidInputOnlyEventCount,
    malformed_token_count: malformedTokenCount,
    over_cached_event_count: overCachedEventCount,
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    buckets: visible
  };
}

export function formatModelIORatioReport(report: ModelIORatioReport, label = "model I/O ratio"): string {
  const lines = [
    `SoulForge Model I/O Ratio — ${label}`,
    `Dimension: ${report.dimension}`,
    `Events: ${String(report.event_count)}; prompt=${String(report.prompt_tokens)} output=${String(report.output_tokens)} cached_input=${String(report.cached_input_tokens)} uncached_input=${String(report.uncached_input_tokens)} io_ratio=${formatRatio(report.output_to_input_ratio)} uncached_io_ratio=${formatRatio(report.uncached_output_to_input_ratio)} cost=${formatUsd(report.cost_usd)} low_output=${String(report.low_output_event_count)} paid_input_only=${String(report.paid_input_only_event_count)} malformed_tokens=${String(report.malformed_token_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No model I/O telemetry found.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    lines.push(
      `- ${bucket.key}: events=${String(bucket.event_count)} prompt=${String(bucket.prompt_tokens)} output=${String(bucket.output_tokens)} completion=${String(bucket.completion_tokens)} reasoning=${String(bucket.reasoning_tokens)} cached_input=${String(bucket.cached_input_tokens)} io_ratio=${formatRatio(bucket.output_to_input_ratio)} uncached_io_ratio=${formatRatio(bucket.uncached_output_to_input_ratio)} cost=${formatUsd(bucket.cost_usd)} low_output=${String(bucket.low_output_event_count)} paid_input_only=${String(bucket.paid_input_only_event_count)} malformed=${String(bucket.malformed_token_count)} over_cached=${String(bucket.over_cached_event_count)}`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function freezeBucket(bucket: MutableIORatioBucket, dimension: ModelIORatioDimension): ModelIORatioBucket {
  const outputTokens = bucket.completion_tokens + bucket.reasoning_tokens;
  const uncachedInput = uncachedInputTokens(bucket.prompt_tokens, bucket.cached_input_tokens);
  return {
    key: bucket.key,
    dimension,
    event_count: bucket.event_count,
    prompt_tokens: bucket.prompt_tokens,
    cached_input_tokens: bucket.cached_input_tokens,
    uncached_input_tokens: uncachedInput,
    completion_tokens: bucket.completion_tokens,
    reasoning_tokens: bucket.reasoning_tokens,
    output_tokens: outputTokens,
    cost_usd: roundMoney(bucket.cost_usd),
    output_to_input_ratio: ratio(outputTokens, bucket.prompt_tokens),
    uncached_output_to_input_ratio: ratio(outputTokens, uncachedInput),
    low_output_event_count: bucket.low_output_event_count,
    paid_input_only_event_count: bucket.paid_input_only_event_count,
    malformed_token_count: bucket.malformed_token_count,
    over_cached_event_count: bucket.over_cached_event_count
  };
}

function extractTokens(event: ObservationEvent): TokenExtraction {
  let malformedCount = 0;
  const values: Record<TokenField, number> = {
    prompt_tokens: 0,
    cached_input_tokens: 0,
    completion_tokens: 0,
    reasoning_tokens: 0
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

function hasIOSignal(event: ObservationEvent, tokens: TokenExtraction, costUsd: number, minCostUsd: number): boolean {
  return tokens.prompt_tokens > 0 || tokens.completion_tokens > 0 || tokens.reasoning_tokens > 0 || tokens.malformed_count > 0 || costUsd > minCostUsd || stringAttribute(event, "model") !== undefined || event.upstream !== undefined;
}

function dimensionKey(event: ObservationEvent, dimension: ModelIORatioDimension): string {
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

function parseTokenValue(value: JsonValue | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) return undefined;
  return value;
}

function validCost(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return 0;
  return value;
}

function uncachedInputTokens(promptTokens: number, cachedInputTokens: number): number {
  return Math.max(0, promptTokens - cachedInputTokens);
}

function ratio(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return roundRatio(numerator / denominator);
}

function validateLimit(limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Model I/O ratio limit must be a positive integer");
  }
}

function validateRatio(value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error("Model I/O ratio threshold must be a non-negative number");
  }
}

function validateMinCost(value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error("Model I/O ratio minimum cost must be a non-negative number");
  }
}

function roundMoney(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function roundRatio(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function formatRatio(value: number | null): string {
  return value === null ? "n/a" : value.toFixed(4);
}

function formatUsd(value: number): string {
  return `$${value.toFixed(6)}`;
}
