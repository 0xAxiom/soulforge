import type { JsonValue, ObservationEvent } from "./types.js";

export type TokenPressureDimension = "model" | "upstream" | "session_id" | "trace_id" | "soul_version";

export interface TokenPressureOptions {
  readonly dimension?: TokenPressureDimension | undefined;
  readonly defaultContextWindowTokens?: number | undefined;
  readonly warnAtRatio?: number | undefined;
  readonly limit?: number | undefined;
}

export interface TokenPressureBucket {
  readonly key: string;
  readonly dimension: TokenPressureDimension;
  readonly event_count: number;
  readonly pressure_event_count: number;
  readonly prompt_tokens: number;
  readonly reserved_output_tokens: number;
  readonly max_context_window_tokens: number;
  readonly max_pressure_ratio: number;
  readonly malformed_token_count: number;
}

export interface TokenPressureReport {
  readonly dimension: TokenPressureDimension;
  readonly event_count: number;
  readonly pressure_event_count: number;
  readonly warn_at_ratio: number;
  readonly malformed_token_count: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly TokenPressureBucket[];
}

interface MutableTokenPressureBucket {
  readonly key: string;
  event_count: number;
  pressure_event_count: number;
  prompt_tokens: number;
  reserved_output_tokens: number;
  max_context_window_tokens: number;
  max_pressure_ratio: number;
  malformed_token_count: number;
}

interface TokenPressureExtraction {
  readonly prompt_tokens: number;
  readonly reserved_output_tokens: number;
  readonly context_window_tokens: number;
  readonly malformed_count: number;
}

export function buildTokenPressureReport(
  events: readonly ObservationEvent[],
  options: TokenPressureOptions = {}
): TokenPressureReport {
  const dimension = options.dimension ?? "model";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const warnAtRatio = options.warnAtRatio ?? 0.8;
  validateLimit(limit);
  validateRatio(warnAtRatio);
  validateOptionalPositiveInteger(options.defaultContextWindowTokens, "default context window tokens");

  const buckets = new Map<string, MutableTokenPressureBucket>();
  let eventCount = 0;
  let pressureEventCount = 0;
  let malformedTokenCount = 0;

  for (const event of events) {
    const tokens = extractTokenPressure(event, options.defaultContextWindowTokens);
    if (!hasPressureSignal(event, tokens)) continue;

    const ratio = pressureRatio(tokens);
    const pressure = ratio >= warnAtRatio;
    const key = dimensionKey(event, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      event_count: 0,
      pressure_event_count: 0,
      prompt_tokens: 0,
      reserved_output_tokens: 0,
      max_context_window_tokens: 0,
      max_pressure_ratio: 0,
      malformed_token_count: 0
    };

    bucket.event_count += 1;
    bucket.pressure_event_count += pressure ? 1 : 0;
    bucket.prompt_tokens += tokens.prompt_tokens;
    bucket.reserved_output_tokens += tokens.reserved_output_tokens;
    bucket.max_context_window_tokens = Math.max(bucket.max_context_window_tokens, tokens.context_window_tokens);
    bucket.max_pressure_ratio = Math.max(bucket.max_pressure_ratio, ratio);
    bucket.malformed_token_count += tokens.malformed_count;
    buckets.set(key, bucket);

    eventCount += 1;
    pressureEventCount += pressure ? 1 : 0;
    malformedTokenCount += tokens.malformed_count;
  }

  const sorted = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension))
    .sort((a, b) => {
      const byPressure = b.max_pressure_ratio - a.max_pressure_ratio;
      if (byPressure !== 0) return byPressure;
      const byEvents = b.pressure_event_count - a.pressure_event_count;
      if (byEvents !== 0) return byEvents;
      return a.key.localeCompare(b.key);
    });
  const visible = sorted.slice(0, limit);

  return {
    dimension,
    event_count: eventCount,
    pressure_event_count: pressureEventCount,
    warn_at_ratio: warnAtRatio,
    malformed_token_count: malformedTokenCount,
    bucket_count: sorted.length,
    omitted_bucket_count: Math.max(0, sorted.length - visible.length),
    buckets: visible
  };
}

export function formatTokenPressureReport(report: TokenPressureReport, label = "token pressure"): string {
  const lines = [
    `SoulForge Token Pressure — ${label}`,
    `Dimension: ${report.dimension}`,
    `Events: ${String(report.event_count)}; pressure_events=${String(report.pressure_event_count)} warn_at=${String(Math.round(report.warn_at_ratio * 100))}% malformed_tokens=${String(report.malformed_token_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No token pressure telemetry found.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    lines.push(
      `- ${bucket.key}: events=${String(bucket.event_count)} pressure_events=${String(bucket.pressure_event_count)} max_pressure=${String(Math.round(bucket.max_pressure_ratio * 100))}% prompt=${String(bucket.prompt_tokens)} reserved_output=${String(bucket.reserved_output_tokens)} max_window=${String(bucket.max_context_window_tokens)} malformed=${String(bucket.malformed_token_count)}`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function extractTokenPressure(event: ObservationEvent, defaultContextWindowTokens: number | undefined): TokenPressureExtraction {
  let malformedCount = 0;
  const promptTokens = parseIntegerAttribute(event.attributes?.prompt_tokens);
  const maxOutputTokens = parseIntegerAttribute(event.attributes?.max_output_tokens);
  const contextWindowTokens = parsePositiveIntegerAttribute(event.attributes?.context_window_tokens) ?? defaultContextWindowTokens ?? 0;

  const tokenValues = [
    event.attributes?.prompt_tokens,
    event.attributes?.cached_input_tokens,
    event.attributes?.max_output_tokens
  ];
  for (const value of tokenValues) {
    if (value !== undefined && parseIntegerAttribute(value) === undefined) malformedCount += 1;
  }
  if (event.attributes?.context_window_tokens !== undefined && parsePositiveIntegerAttribute(event.attributes.context_window_tokens) === undefined) {
    malformedCount += 1;
  }

  return {
    prompt_tokens: promptTokens ?? 0,
    reserved_output_tokens: maxOutputTokens ?? 0,
    context_window_tokens: contextWindowTokens,
    malformed_count: malformedCount
  };
}

function pressureRatio(tokens: TokenPressureExtraction): number {
  if (tokens.context_window_tokens <= 0) return 0;
  return Math.min(1, (tokens.prompt_tokens + tokens.reserved_output_tokens) / tokens.context_window_tokens);
}

function hasPressureSignal(event: ObservationEvent, tokens: TokenPressureExtraction): boolean {
  return tokens.prompt_tokens > 0 || tokens.reserved_output_tokens > 0 || tokens.context_window_tokens > 0 || tokens.malformed_count > 0 || stringAttribute(event, "model") !== undefined || event.upstream !== undefined;
}

function freezeBucket(bucket: MutableTokenPressureBucket, dimension: TokenPressureDimension): TokenPressureBucket {
  return {
    key: bucket.key,
    dimension,
    event_count: bucket.event_count,
    pressure_event_count: bucket.pressure_event_count,
    prompt_tokens: bucket.prompt_tokens,
    reserved_output_tokens: bucket.reserved_output_tokens,
    max_context_window_tokens: bucket.max_context_window_tokens,
    max_pressure_ratio: roundRatio(bucket.max_pressure_ratio),
    malformed_token_count: bucket.malformed_token_count
  };
}

function dimensionKey(event: ObservationEvent, dimension: TokenPressureDimension): string {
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

function parsePositiveIntegerAttribute(value: JsonValue | undefined): number | undefined {
  const parsed = parseIntegerAttribute(value);
  if (parsed === undefined || parsed <= 0) return undefined;
  return parsed;
}

function validateLimit(limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Token pressure limit must be a positive integer");
  }
}

function validateRatio(value: number): void {
  if (!Number.isFinite(value) || value <= 0 || value > 1) {
    throw new Error("Token pressure warning ratio must be greater than 0 and at most 1");
  }
}

function validateOptionalPositiveInteger(value: number | undefined, label: string): void {
  if (value !== undefined && (!Number.isInteger(value) || value <= 0)) {
    throw new Error(`Token pressure ${label} must be a positive integer`);
  }
}

function roundRatio(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
