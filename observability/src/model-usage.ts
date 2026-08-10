import type { JsonValue, ObservationEvent } from "./types.js";

export type ModelUsageDimension = "model" | "upstream" | "session_id" | "trace_id" | "soul_version";

export interface ModelUsageOptions {
  readonly dimension?: ModelUsageDimension | undefined;
  readonly limit?: number | undefined;
}

export interface ModelUsageBucket {
  readonly key: string;
  readonly dimension: ModelUsageDimension;
  readonly event_count: number;
  readonly prompt_tokens: number;
  readonly completion_tokens: number;
  readonly reasoning_tokens: number;
  readonly cached_input_tokens: number;
  readonly total_tokens: number;
  readonly cost_usd: number;
}

export interface ModelUsageReport {
  readonly dimension: ModelUsageDimension;
  readonly event_count: number;
  readonly prompt_tokens: number;
  readonly completion_tokens: number;
  readonly reasoning_tokens: number;
  readonly cached_input_tokens: number;
  readonly total_tokens: number;
  readonly cost_usd: number;
  readonly malformed_token_count: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly ModelUsageBucket[];
}

interface MutableModelUsageBucket {
  readonly key: string;
  event_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens: number;
  cached_input_tokens: number;
  cost_usd: number;
}

interface TokenExtraction {
  readonly prompt_tokens: number;
  readonly completion_tokens: number;
  readonly reasoning_tokens: number;
  readonly cached_input_tokens: number;
  readonly malformed_count: number;
}

const TOKEN_FIELDS = ["prompt_tokens", "completion_tokens", "reasoning_tokens", "cached_input_tokens"] as const;

type TokenField = typeof TOKEN_FIELDS[number];

export function buildModelUsageReport(
  events: readonly ObservationEvent[],
  options: ModelUsageOptions = {}
): ModelUsageReport {
  const dimension = options.dimension ?? "model";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);

  const buckets = new Map<string, MutableModelUsageBucket>();
  let eventCount = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let cachedInputTokens = 0;
  let costUsd = 0;
  let malformedTokenCount = 0;

  for (const event of events) {
    const tokens = extractTokens(event);
    if (!hasUsageSignal(event, tokens)) continue;

    const key = dimensionKey(event, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      event_count: 0,
      prompt_tokens: 0,
      completion_tokens: 0,
      reasoning_tokens: 0,
      cached_input_tokens: 0,
      cost_usd: 0
    };

    bucket.event_count += 1;
    bucket.prompt_tokens += tokens.prompt_tokens;
    bucket.completion_tokens += tokens.completion_tokens;
    bucket.reasoning_tokens += tokens.reasoning_tokens;
    bucket.cached_input_tokens += tokens.cached_input_tokens;
    bucket.cost_usd += validCost(event.cost_usd);
    buckets.set(key, bucket);

    eventCount += 1;
    promptTokens += tokens.prompt_tokens;
    completionTokens += tokens.completion_tokens;
    reasoningTokens += tokens.reasoning_tokens;
    cachedInputTokens += tokens.cached_input_tokens;
    costUsd += validCost(event.cost_usd);
    malformedTokenCount += tokens.malformed_count;
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension))
    .sort((a, b) => {
      const byTokens = b.total_tokens - a.total_tokens;
      if (byTokens !== 0) return byTokens;
      const byCost = b.cost_usd - a.cost_usd;
      if (byCost !== 0) return byCost;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    event_count: eventCount,
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    reasoning_tokens: reasoningTokens,
    cached_input_tokens: cachedInputTokens,
    total_tokens: promptTokens + completionTokens + reasoningTokens,
    cost_usd: roundUsd(costUsd),
    malformed_token_count: malformedTokenCount,
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    buckets: visible
  };
}

export function formatModelUsageReport(report: ModelUsageReport, label = "model usage"): string {
  const lines = [
    `SoulForge Model Usage — ${label}`,
    `Dimension: ${report.dimension}`,
    `Events: ${String(report.event_count)}; tokens=${String(report.total_tokens)} prompt=${String(report.prompt_tokens)} completion=${String(report.completion_tokens)} reasoning=${String(report.reasoning_tokens)} cached_input=${String(report.cached_input_tokens)} cost=$${report.cost_usd.toFixed(6)} malformed_tokens=${String(report.malformed_token_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No model usage telemetry found.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    lines.push(
      `- ${bucket.key}: events=${String(bucket.event_count)} tokens=${String(bucket.total_tokens)} prompt=${String(bucket.prompt_tokens)} completion=${String(bucket.completion_tokens)} reasoning=${String(bucket.reasoning_tokens)} cached_input=${String(bucket.cached_input_tokens)} cost=$${bucket.cost_usd.toFixed(6)}`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function freezeBucket(bucket: MutableModelUsageBucket, dimension: ModelUsageDimension): ModelUsageBucket {
  const totalTokens = bucket.prompt_tokens + bucket.completion_tokens + bucket.reasoning_tokens;
  return {
    key: bucket.key,
    dimension,
    event_count: bucket.event_count,
    prompt_tokens: bucket.prompt_tokens,
    completion_tokens: bucket.completion_tokens,
    reasoning_tokens: bucket.reasoning_tokens,
    cached_input_tokens: bucket.cached_input_tokens,
    total_tokens: totalTokens,
    cost_usd: roundUsd(bucket.cost_usd)
  };
}

function extractTokens(event: ObservationEvent): TokenExtraction {
  let malformedCount = 0;
  const values: Record<TokenField, number> = {
    prompt_tokens: 0,
    completion_tokens: 0,
    reasoning_tokens: 0,
    cached_input_tokens: 0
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

  return {
    prompt_tokens: values.prompt_tokens,
    completion_tokens: values.completion_tokens,
    reasoning_tokens: values.reasoning_tokens,
    cached_input_tokens: values.cached_input_tokens,
    malformed_count: malformedCount
  };
}

function parseTokenValue(value: JsonValue | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) return undefined;
  return value;
}

function hasUsageSignal(event: ObservationEvent, tokens: TokenExtraction): boolean {
  const model = stringAttribute(event, "model");
  const provider = stringAttribute(event, "provider");
  return model !== undefined || provider !== undefined || event.upstream !== undefined || tokens.malformed_count > 0 || tokens.prompt_tokens > 0 || tokens.completion_tokens > 0 || tokens.reasoning_tokens > 0 || tokens.cached_input_tokens > 0 || validCost(event.cost_usd) > 0;
}

function dimensionKey(event: ObservationEvent, dimension: ModelUsageDimension): string {
  switch (dimension) {
    case "model": return stringAttribute(event, "model") ?? "unknown-model";
    case "upstream": return upstreamKey(event);
    case "session_id": return event.session_id?.trim() || "unknown-session";
    case "trace_id": return event.trace_id.trim() || "unknown-trace";
    case "soul_version": return event.soul_version?.trim() || "unknown-soul";
  }
}

function upstreamKey(event: ObservationEvent): string {
  const explicit = event.upstream?.trim();
  if (explicit !== undefined && explicit.length > 0) return explicit;
  return stringAttribute(event, "provider") ?? "unknown-upstream";
}

function stringAttribute(event: ObservationEvent, key: string): string | undefined {
  const value = event.attributes?.[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function validCost(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return 0;
  return value;
}

function validateLimit(limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Model usage limit must be a positive integer");
  }
}

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
