import type { ObservationEvent } from "./types.js";

export type ModelPolicyDimension = "model" | "upstream" | "session_id" | "trace_id" | "soul_version";

export interface ModelPolicyOptions {
  readonly dimension?: ModelPolicyDimension | undefined;
  readonly allowedModels?: readonly string[] | undefined;
  readonly deniedModels?: readonly string[] | undefined;
  readonly requiredUpstreams?: readonly string[] | undefined;
  readonly limit?: number | undefined;
}

export interface ModelPolicyModelCount {
  readonly model: string;
  readonly count: number;
}

export interface ModelPolicyBucket {
  readonly key: string;
  readonly dimension: ModelPolicyDimension;
  readonly event_count: number;
  readonly allowed_count: number;
  readonly violation_count: number;
  readonly denied_model_count: number;
  readonly unexpected_model_count: number;
  readonly missing_model_count: number;
  readonly unexpected_upstream_count: number;
  readonly missing_upstream_count: number;
  readonly malformed_field_count: number;
  readonly cost_usd: number;
  readonly models: readonly ModelPolicyModelCount[];
}

export interface ModelPolicyReport {
  readonly dimension: ModelPolicyDimension;
  readonly event_count: number;
  readonly allowed_count: number;
  readonly violation_count: number;
  readonly denied_model_count: number;
  readonly unexpected_model_count: number;
  readonly missing_model_count: number;
  readonly unexpected_upstream_count: number;
  readonly missing_upstream_count: number;
  readonly malformed_field_count: number;
  readonly cost_usd: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly ModelPolicyBucket[];
}

interface NormalizedPolicy {
  readonly allowedModels?: ReadonlySet<string> | undefined;
  readonly deniedModels: ReadonlySet<string>;
  readonly requiredUpstreams?: ReadonlySet<string> | undefined;
}

interface ModelCallExtraction {
  readonly model?: string | undefined;
  readonly upstream?: string | undefined;
  readonly malformed_field_count: number;
}

interface MutableModelPolicyBucket {
  readonly key: string;
  event_count: number;
  allowed_count: number;
  violation_count: number;
  denied_model_count: number;
  unexpected_model_count: number;
  missing_model_count: number;
  unexpected_upstream_count: number;
  missing_upstream_count: number;
  malformed_field_count: number;
  cost_usd: number;
  models: Map<string, number>;
}

const MODEL_FIELDS = ["model", "selected_model", "response_model"] as const;
const UPSTREAM_FIELDS = ["upstream", "provider"] as const;

export function auditModelPolicy(events: readonly ObservationEvent[], options: ModelPolicyOptions = {}): ModelPolicyReport {
  const dimension = options.dimension ?? "model";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);
  const policy = normalizePolicy(options);
  const buckets = new Map<string, MutableModelPolicyBucket>();

  let eventCount = 0;
  let allowedCount = 0;
  let violationCount = 0;
  let deniedModelCount = 0;
  let unexpectedModelCount = 0;
  let missingModelCount = 0;
  let unexpectedUpstreamCount = 0;
  let missingUpstreamCount = 0;
  let malformedFieldCount = 0;
  let costUsd = 0;

  for (const event of events) {
    const call = extractModelCall(event);
    if (call === undefined) continue;

    const result = evaluateCall(call, policy);
    const key = dimensionKey(event, call, dimension);
    const bucket = buckets.get(key) ?? createBucket(key);
    const eventCost = parseCost(event.cost_usd);

    bucket.event_count += 1;
    bucket.allowed_count += result.violation_count === 0 ? 1 : 0;
    bucket.violation_count += result.violation_count;
    bucket.denied_model_count += result.denied_model_count;
    bucket.unexpected_model_count += result.unexpected_model_count;
    bucket.missing_model_count += result.missing_model_count;
    bucket.unexpected_upstream_count += result.unexpected_upstream_count;
    bucket.missing_upstream_count += result.missing_upstream_count;
    bucket.malformed_field_count += call.malformed_field_count;
    bucket.cost_usd += eventCost;
    bucket.models.set(call.model ?? "unknown-model", (bucket.models.get(call.model ?? "unknown-model") ?? 0) + 1);
    buckets.set(key, bucket);

    eventCount += 1;
    allowedCount += result.violation_count === 0 ? 1 : 0;
    violationCount += result.violation_count;
    deniedModelCount += result.denied_model_count;
    unexpectedModelCount += result.unexpected_model_count;
    missingModelCount += result.missing_model_count;
    unexpectedUpstreamCount += result.unexpected_upstream_count;
    missingUpstreamCount += result.missing_upstream_count;
    malformedFieldCount += call.malformed_field_count;
    costUsd += eventCost;
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension))
    .sort((a, b) => {
      const byViolations = b.violation_count - a.violation_count;
      if (byViolations !== 0) return byViolations;
      const byEvents = b.event_count - a.event_count;
      if (byEvents !== 0) return byEvents;
      const byCost = b.cost_usd - a.cost_usd;
      if (byCost !== 0) return byCost;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    event_count: eventCount,
    allowed_count: allowedCount,
    violation_count: violationCount,
    denied_model_count: deniedModelCount,
    unexpected_model_count: unexpectedModelCount,
    missing_model_count: missingModelCount,
    unexpected_upstream_count: unexpectedUpstreamCount,
    missing_upstream_count: missingUpstreamCount,
    malformed_field_count: malformedFieldCount,
    cost_usd: costUsd,
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    buckets: visible
  };
}

export function formatModelPolicyReport(report: ModelPolicyReport, label = "model policy"): string {
  const lines = [
    `SoulForge Model Policy — ${label}`,
    `Dimension: ${report.dimension}`,
    `Events: ${String(report.event_count)}; allowed=${String(report.allowed_count)} violations=${String(report.violation_count)} denied_model=${String(report.denied_model_count)} unexpected_model=${String(report.unexpected_model_count)} missing_model=${String(report.missing_model_count)} upstream_issues=${String(report.unexpected_upstream_count + report.missing_upstream_count)} malformed_fields=${String(report.malformed_field_count)} cost_usd=${report.cost_usd.toFixed(6)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No model-call telemetry found.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    const models = bucket.models.map((entry) => `${entry.model}:${String(entry.count)}`).join(", ");
    lines.push(
      `- ${bucket.key}: events=${String(bucket.event_count)} allowed=${String(bucket.allowed_count)} violations=${String(bucket.violation_count)} denied=${String(bucket.denied_model_count)} unexpected_model=${String(bucket.unexpected_model_count)} missing_model=${String(bucket.missing_model_count)} upstream_issues=${String(bucket.unexpected_upstream_count + bucket.missing_upstream_count)} malformed=${String(bucket.malformed_field_count)} cost_usd=${bucket.cost_usd.toFixed(6)} models=[${models}]`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function extractModelCall(event: ObservationEvent): ModelCallExtraction | undefined {
  const model = firstStringAttribute(event, MODEL_FIELDS);
  const eventUpstream = event.upstream?.trim();
  const upstream = eventUpstream === undefined || eventUpstream.length === 0 ? firstStringAttribute(event, UPSTREAM_FIELDS) : normalizeValue(eventUpstream);
  const malformed = malformedFieldCount(event);
  const hasModelSignal = model !== undefined || upstream !== undefined || event.name.toLowerCase().includes("model") || malformed > 0;
  if (!hasModelSignal) return undefined;
  return { model, upstream, malformed_field_count: malformed };
}

function evaluateCall(call: ModelCallExtraction, policy: NormalizedPolicy): Omit<ModelPolicyBucket, "key" | "dimension" | "event_count" | "allowed_count" | "cost_usd" | "models"> {
  let deniedModelCount = 0;
  let unexpectedModelCount = 0;
  let missingModelCount = 0;
  let unexpectedUpstreamCount = 0;
  let missingUpstreamCount = 0;

  if (call.model === undefined) {
    missingModelCount = 1;
  } else {
    if (policy.deniedModels.has(call.model)) deniedModelCount = 1;
    if (policy.allowedModels !== undefined && !policy.allowedModels.has(call.model)) unexpectedModelCount = 1;
  }

  if (policy.requiredUpstreams !== undefined) {
    if (call.upstream === undefined) {
      missingUpstreamCount = 1;
    } else if (!policy.requiredUpstreams.has(call.upstream)) {
      unexpectedUpstreamCount = 1;
    }
  }

  const violationCount = deniedModelCount + unexpectedModelCount + missingModelCount + unexpectedUpstreamCount + missingUpstreamCount;
  return {
    violation_count: violationCount,
    denied_model_count: deniedModelCount,
    unexpected_model_count: unexpectedModelCount,
    missing_model_count: missingModelCount,
    unexpected_upstream_count: unexpectedUpstreamCount,
    missing_upstream_count: missingUpstreamCount,
    malformed_field_count: call.malformed_field_count
  };
}

function dimensionKey(event: ObservationEvent, call: ModelCallExtraction, dimension: ModelPolicyDimension): string {
  switch (dimension) {
    case "model": return call.model ?? "unknown-model";
    case "upstream": return call.upstream ?? "unknown-upstream";
    case "session_id": return event.session_id?.trim() || "unknown-session";
    case "trace_id": return event.trace_id.trim() || "unknown-trace";
    case "soul_version": return event.soul_version?.trim() || "unknown-soul";
  }
}

function normalizePolicy(options: ModelPolicyOptions): NormalizedPolicy {
  return {
    allowedModels: options.allowedModels === undefined ? undefined : normalizeList(options.allowedModels, "allowedModels"),
    deniedModels: normalizeList(options.deniedModels ?? [], "deniedModels"),
    requiredUpstreams: options.requiredUpstreams === undefined ? undefined : normalizeList(options.requiredUpstreams, "requiredUpstreams")
  };
}

function normalizeList(values: readonly string[], label: string): ReadonlySet<string> {
  const normalized = values.map((value) => normalizeValue(value)).filter((value) => value.length > 0);
  if (normalized.length !== new Set(normalized).size) {
    throw new Error(`${label} must not contain duplicate values`);
  }
  return new Set(normalized);
}

function createBucket(key: string): MutableModelPolicyBucket {
  return {
    key,
    event_count: 0,
    allowed_count: 0,
    violation_count: 0,
    denied_model_count: 0,
    unexpected_model_count: 0,
    missing_model_count: 0,
    unexpected_upstream_count: 0,
    missing_upstream_count: 0,
    malformed_field_count: 0,
    cost_usd: 0,
    models: new Map<string, number>()
  };
}

function freezeBucket(bucket: MutableModelPolicyBucket, dimension: ModelPolicyDimension): ModelPolicyBucket {
  return {
    key: bucket.key,
    dimension,
    event_count: bucket.event_count,
    allowed_count: bucket.allowed_count,
    violation_count: bucket.violation_count,
    denied_model_count: bucket.denied_model_count,
    unexpected_model_count: bucket.unexpected_model_count,
    missing_model_count: bucket.missing_model_count,
    unexpected_upstream_count: bucket.unexpected_upstream_count,
    missing_upstream_count: bucket.missing_upstream_count,
    malformed_field_count: bucket.malformed_field_count,
    cost_usd: bucket.cost_usd,
    models: [...bucket.models.entries()]
      .map(([model, count]) => ({ model, count }))
      .sort((a, b) => {
        const byCount = b.count - a.count;
        if (byCount !== 0) return byCount;
        return a.model.localeCompare(b.model);
      })
  };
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

function malformedFieldCount(event: ObservationEvent): number {
  let count = 0;
  for (const key of [...MODEL_FIELDS, ...UPSTREAM_FIELDS]) {
    const value = event.attributes?.[key];
    if (value !== undefined && typeof value !== "string") count += 1;
  }
  return count;
}

function parseCost(cost: number | undefined): number {
  if (cost === undefined || !Number.isFinite(cost) || cost <= 0) return 0;
  return cost;
}

function normalizeValue(value: string): string {
  return value.trim().toLowerCase().replaceAll(/[^a-z0-9._:/-]+/g, "-").replaceAll(/^-+|-+$/g, "");
}

function validateLimit(limit: number): void {
  if (limit === Number.POSITIVE_INFINITY) return;
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error("limit must be a positive integer");
  }
}
