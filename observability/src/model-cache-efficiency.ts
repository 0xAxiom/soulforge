import type { JsonValue, ObservationEvent } from "./types.js";

export type ModelCacheEfficiencyDimension = "model" | "upstream" | "session_id" | "trace_id" | "soul_version";

export interface ModelCacheEfficiencyOptions {
  readonly dimension?: ModelCacheEfficiencyDimension | undefined;
  readonly limit?: number | undefined;
}

export interface ModelCacheEfficiencyBucket {
  readonly key: string;
  readonly dimension: ModelCacheEfficiencyDimension;
  readonly event_count: number;
  readonly prompt_tokens: number;
  readonly cached_input_tokens: number;
  readonly uncached_input_tokens: number;
  readonly cache_hit_rate: number;
  readonly malformed_token_count: number;
  readonly over_cached_event_count: number;
}

export interface ModelCacheEfficiencyReport {
  readonly dimension: ModelCacheEfficiencyDimension;
  readonly event_count: number;
  readonly prompt_tokens: number;
  readonly cached_input_tokens: number;
  readonly uncached_input_tokens: number;
  readonly cache_hit_rate: number;
  readonly malformed_token_count: number;
  readonly over_cached_event_count: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly ModelCacheEfficiencyBucket[];
}

interface MutableCacheBucket {
  readonly key: string;
  event_count: number;
  prompt_tokens: number;
  cached_input_tokens: number;
  malformed_token_count: number;
  over_cached_event_count: number;
}

interface CacheTokenExtraction {
  readonly prompt_tokens: number;
  readonly cached_input_tokens: number;
  readonly malformed_count: number;
}

const CACHE_TOKEN_FIELDS = ["prompt_tokens", "cached_input_tokens"] as const;
type CacheTokenField = typeof CACHE_TOKEN_FIELDS[number];

export function buildModelCacheEfficiencyReport(
  events: readonly ObservationEvent[],
  options: ModelCacheEfficiencyOptions = {}
): ModelCacheEfficiencyReport {
  const dimension = options.dimension ?? "model";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);

  const buckets = new Map<string, MutableCacheBucket>();
  let eventCount = 0;
  let promptTokens = 0;
  let cachedInputTokens = 0;
  let malformedTokenCount = 0;
  let overCachedEventCount = 0;

  for (const event of events) {
    const tokens = extractCacheTokens(event);
    if (!hasCacheSignal(tokens)) continue;

    const key = dimensionKey(event, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      event_count: 0,
      prompt_tokens: 0,
      cached_input_tokens: 0,
      malformed_token_count: 0,
      over_cached_event_count: 0
    };

    const overCached = tokens.cached_input_tokens > tokens.prompt_tokens && tokens.prompt_tokens > 0;
    bucket.event_count += 1;
    bucket.prompt_tokens += tokens.prompt_tokens;
    bucket.cached_input_tokens += tokens.cached_input_tokens;
    bucket.malformed_token_count += tokens.malformed_count;
    if (overCached) bucket.over_cached_event_count += 1;
    buckets.set(key, bucket);

    eventCount += 1;
    promptTokens += tokens.prompt_tokens;
    cachedInputTokens += tokens.cached_input_tokens;
    malformedTokenCount += tokens.malformed_count;
    if (overCached) overCachedEventCount += 1;
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension))
    .sort((a, b) => {
      const byUncached = b.uncached_input_tokens - a.uncached_input_tokens;
      if (byUncached !== 0) return byUncached;
      const byPrompt = b.prompt_tokens - a.prompt_tokens;
      if (byPrompt !== 0) return byPrompt;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    event_count: eventCount,
    prompt_tokens: promptTokens,
    cached_input_tokens: cachedInputTokens,
    uncached_input_tokens: uncachedInputTokens(promptTokens, cachedInputTokens),
    cache_hit_rate: cacheHitRate(promptTokens, cachedInputTokens),
    malformed_token_count: malformedTokenCount,
    over_cached_event_count: overCachedEventCount,
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    buckets: visible
  };
}

export function formatModelCacheEfficiencyReport(report: ModelCacheEfficiencyReport, label = "model cache efficiency"): string {
  const lines = [
    `SoulForge Model Cache Efficiency — ${label}`,
    `Dimension: ${report.dimension}`,
    `Events: ${String(report.event_count)}; prompt=${String(report.prompt_tokens)} cached_input=${String(report.cached_input_tokens)} uncached_input=${String(report.uncached_input_tokens)} hit_rate=${formatPercent(report.cache_hit_rate)} malformed_tokens=${String(report.malformed_token_count)} over_cached_events=${String(report.over_cached_event_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No model cache telemetry found.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    lines.push(
      `- ${bucket.key}: events=${String(bucket.event_count)} prompt=${String(bucket.prompt_tokens)} cached_input=${String(bucket.cached_input_tokens)} uncached_input=${String(bucket.uncached_input_tokens)} hit_rate=${formatPercent(bucket.cache_hit_rate)} malformed_tokens=${String(bucket.malformed_token_count)} over_cached_events=${String(bucket.over_cached_event_count)}`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function freezeBucket(bucket: MutableCacheBucket, dimension: ModelCacheEfficiencyDimension): ModelCacheEfficiencyBucket {
  return {
    key: bucket.key,
    dimension,
    event_count: bucket.event_count,
    prompt_tokens: bucket.prompt_tokens,
    cached_input_tokens: bucket.cached_input_tokens,
    uncached_input_tokens: uncachedInputTokens(bucket.prompt_tokens, bucket.cached_input_tokens),
    cache_hit_rate: cacheHitRate(bucket.prompt_tokens, bucket.cached_input_tokens),
    malformed_token_count: bucket.malformed_token_count,
    over_cached_event_count: bucket.over_cached_event_count
  };
}

function extractCacheTokens(event: ObservationEvent): CacheTokenExtraction {
  let malformedCount = 0;
  const values: Record<CacheTokenField, number> = {
    prompt_tokens: 0,
    cached_input_tokens: 0
  };

  for (const field of CACHE_TOKEN_FIELDS) {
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
    cached_input_tokens: values.cached_input_tokens,
    malformed_count: malformedCount
  };
}

function parseTokenValue(value: JsonValue | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) return undefined;
  return value;
}

function hasCacheSignal(tokens: CacheTokenExtraction): boolean {
  return tokens.prompt_tokens > 0 || tokens.cached_input_tokens > 0 || tokens.malformed_count > 0;
}

function dimensionKey(event: ObservationEvent, dimension: ModelCacheEfficiencyDimension): string {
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

function uncachedInputTokens(promptTokens: number, cachedInputTokens: number): number {
  return Math.max(0, promptTokens - cachedInputTokens);
}

function cacheHitRate(promptTokens: number, cachedInputTokens: number): number {
  if (promptTokens <= 0) return cachedInputTokens > 0 ? 1 : 0;
  return Math.min(1, roundRate(cachedInputTokens / promptTokens));
}

function validateLimit(limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Model cache efficiency limit must be a positive integer");
  }
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function roundRate(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
