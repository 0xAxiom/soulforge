import type { ObservationEvent } from "./types.js";

export type CostPerSuccessDimension = "name" | "tool" | "soul_version" | "session_id" | "trace_id";

export interface CostPerSuccessOptions {
  readonly dimension?: CostPerSuccessDimension | undefined;
  readonly limit?: number | undefined;
}

export interface CostPerSuccessBucket {
  readonly key: string;
  readonly dimension: CostPerSuccessDimension;
  readonly cost_usd: number;
  readonly usdc_amount: number;
  readonly cost_event_count: number;
  readonly success_count: number;
  readonly failure_count: number;
  readonly cost_per_success_usd: number | null;
  readonly usdc_per_success: number | null;
  readonly zero_success_spend: boolean;
}

export interface CostPerSuccessReport {
  readonly dimension: CostPerSuccessDimension;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly total_cost_usd: number;
  readonly total_usdc_amount: number;
  readonly total_cost_event_count: number;
  readonly total_success_count: number;
  readonly total_failure_count: number;
  readonly malformed_cost_count: number;
  readonly buckets: readonly CostPerSuccessBucket[];
}

interface MutableBucket {
  readonly key: string;
  cost_usd: number;
  usdc_amount: number;
  cost_event_count: number;
  success_count: number;
  failure_count: number;
}

const OUTCOME_KINDS = new Set(["tool_call", "generation", "receipt", "handoff"]);

export function buildCostPerSuccessReport(
  events: readonly ObservationEvent[],
  options: CostPerSuccessOptions = {}
): CostPerSuccessReport {
  const dimension = options.dimension ?? "tool";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);

  const buckets = new Map<string, MutableBucket>();
  let totalCostUsd = 0;
  let totalUsdcAmount = 0;
  let totalCostEventCount = 0;
  let totalSuccessCount = 0;
  let totalFailureCount = 0;
  let malformedCostCount = 0;

  for (const event of events) {
    const key = dimensionKey(event, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      cost_usd: 0,
      usdc_amount: 0,
      cost_event_count: 0,
      success_count: 0,
      failure_count: 0
    };

    let touched = false;
    if (event.kind === "cost" || event.cost_usd !== undefined || event.usdc_amount !== undefined) {
      const parsedCost = parseNonNegativeNumber(event.cost_usd);
      const parsedUsdc = parseNonNegativeString(event.usdc_amount);
      if (event.cost_usd !== undefined && parsedCost === null) malformedCostCount += 1;
      if (event.usdc_amount !== undefined && parsedUsdc === null) malformedCostCount += 1;
      bucket.cost_usd += parsedCost ?? 0;
      bucket.usdc_amount += parsedUsdc ?? 0;
      bucket.cost_event_count += 1;
      totalCostUsd += parsedCost ?? 0;
      totalUsdcAmount += parsedUsdc ?? 0;
      totalCostEventCount += 1;
      touched = true;
    }

    if (isOutcomeEvent(event)) {
      if (event.ok) {
        bucket.success_count += 1;
        totalSuccessCount += 1;
      } else {
        bucket.failure_count += 1;
        totalFailureCount += 1;
      }
      touched = true;
    } else if (event.kind === "error" || !event.ok) {
      bucket.failure_count += 1;
      totalFailureCount += 1;
      touched = true;
    }

    if (touched) buckets.set(key, bucket);
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension))
    .sort((a, b) => {
      const byZeroSuccess = Number(b.zero_success_spend) - Number(a.zero_success_spend);
      if (byZeroSuccess !== 0) return byZeroSuccess;
      const byCostPerSuccess = nullableDesc(a.cost_per_success_usd, b.cost_per_success_usd);
      if (byCostPerSuccess !== 0) return byCostPerSuccess;
      const bySpend = b.cost_usd - a.cost_usd;
      if (bySpend !== 0) return bySpend;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    total_cost_usd: roundMoney(totalCostUsd),
    total_usdc_amount: roundMoney(totalUsdcAmount),
    total_cost_event_count: totalCostEventCount,
    total_success_count: totalSuccessCount,
    total_failure_count: totalFailureCount,
    malformed_cost_count: malformedCostCount,
    buckets: visible
  };
}

export function formatCostPerSuccessReport(report: CostPerSuccessReport, label = "events"): string {
  const lines = [
    `SoulForge Cost Per Success — ${label}`,
    `Dimension: ${report.dimension}`,
    `Totals: cost=$${report.total_cost_usd.toFixed(6)} usdc=${report.total_usdc_amount.toFixed(6)} cost_events=${String(report.total_cost_event_count)} successes=${String(report.total_success_count)} failures=${String(report.total_failure_count)} malformed_costs=${String(report.malformed_cost_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No spend or outcome events found.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    const usdPerSuccess = bucket.cost_per_success_usd === null ? "n/a" : `$${bucket.cost_per_success_usd.toFixed(6)}`;
    const usdcPerSuccess = bucket.usdc_per_success === null ? "n/a" : bucket.usdc_per_success.toFixed(6);
    lines.push(
      `- ${bucket.key}: spend=$${bucket.cost_usd.toFixed(6)} usdc=${bucket.usdc_amount.toFixed(6)} successes=${String(bucket.success_count)} failures=${String(bucket.failure_count)} cost_per_success=${usdPerSuccess} usdc_per_success=${usdcPerSuccess}${bucket.zero_success_spend ? " ZERO_SUCCESS_SPEND" : ""}`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function isOutcomeEvent(event: ObservationEvent): boolean {
  return OUTCOME_KINDS.has(event.kind);
}

function freezeBucket(bucket: MutableBucket, dimension: CostPerSuccessDimension): CostPerSuccessBucket {
  const costPerSuccess = bucket.success_count > 0 ? roundMoney(bucket.cost_usd / bucket.success_count) : null;
  const usdcPerSuccess = bucket.success_count > 0 ? roundMoney(bucket.usdc_amount / bucket.success_count) : null;
  return {
    key: bucket.key,
    dimension,
    cost_usd: roundMoney(bucket.cost_usd),
    usdc_amount: roundMoney(bucket.usdc_amount),
    cost_event_count: bucket.cost_event_count,
    success_count: bucket.success_count,
    failure_count: bucket.failure_count,
    cost_per_success_usd: costPerSuccess,
    usdc_per_success: usdcPerSuccess,
    zero_success_spend: bucket.success_count === 0 && (bucket.cost_usd > 0 || bucket.usdc_amount > 0)
  };
}

function dimensionKey(event: ObservationEvent, dimension: CostPerSuccessDimension): string {
  switch (dimension) {
    case "name": return event.name.trim() || "unknown-name";
    case "tool": return event.tool?.trim() || "unknown-tool";
    case "soul_version": return event.soul_version?.trim() || "unknown-soul";
    case "session_id": return event.session_id?.trim() || "unknown-session";
    case "trace_id": return event.trace_id.trim() || "unknown-trace";
  }
}

function parseNonNegativeNumber(value: number | undefined): number | null {
  if (value === undefined) return null;
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

function parseNonNegativeString(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Number.parseFloat(value.trim());
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

function validateLimit(limit: number): void {
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Cost per success limit must be a positive integer");
  }
}

function nullableDesc(left: number | null, right: number | null): number {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return right - left;
}

function roundMoney(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
