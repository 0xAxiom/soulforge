import type { ObservationEvent } from "./types.js";

export type CostAttributionDimension = "name" | "tool" | "soul_version" | "session_id" | "trace_id";

export interface CostAttributionBucket {
  readonly key: string;
  readonly dimension: CostAttributionDimension;
  readonly events: number;
  readonly total_cost_usd: number;
  readonly total_usdc_amount: number;
  readonly percent_of_total_cost: number;
  readonly first_seen_at?: string | undefined;
  readonly last_seen_at?: string | undefined;
}

export interface CostAttributionOptions {
  readonly dimension?: CostAttributionDimension | undefined;
  readonly includeZeroCostEvents?: boolean | undefined;
  readonly limit?: number | undefined;
}

export interface CostAttributionReport {
  readonly dimension: CostAttributionDimension;
  readonly total_events: number;
  readonly total_cost_usd: number;
  readonly total_usdc_amount: number;
  readonly buckets: readonly CostAttributionBucket[];
}

interface MutableBucket {
  key: string;
  dimension: CostAttributionDimension;
  events: number;
  total_cost_usd: number;
  total_usdc_amount: number;
  first_seen_at?: string | undefined;
  last_seen_at?: string | undefined;
}

export function attributeCosts(
  events: readonly ObservationEvent[],
  options: CostAttributionOptions = {}
): CostAttributionReport {
  const dimension = options.dimension ?? "name";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  if (!Number.isFinite(limit) && limit !== Number.POSITIVE_INFINITY) {
    throw new Error("Cost attribution limit must be a positive integer");
  }
  if (limit <= 0) {
    throw new Error("Cost attribution limit must be a positive integer");
  }

  const buckets = new Map<string, MutableBucket>();
  let totalEvents = 0;
  let totalCostUsd = 0;
  let totalUsdcAmount = 0;

  for (const event of events) {
    if (event.kind !== "cost") continue;
    const costUsd = event.cost_usd ?? 0;
    const usdcAmount = parseUsdcAmount(event.usdc_amount);
    if (!options.includeZeroCostEvents && costUsd === 0 && usdcAmount === 0) continue;

    const key = dimensionValue(event, dimension);
    const bucket = buckets.get(key) ?? {
      key,
      dimension,
      events: 0,
      total_cost_usd: 0,
      total_usdc_amount: 0
    };

    bucket.events += 1;
    bucket.total_cost_usd += costUsd;
    bucket.total_usdc_amount += usdcAmount;
    bucket.first_seen_at = earlier(bucket.first_seen_at, event.at);
    bucket.last_seen_at = later(bucket.last_seen_at, event.at);
    buckets.set(key, bucket);

    totalEvents += 1;
    totalCostUsd += costUsd;
    totalUsdcAmount += usdcAmount;
  }

  const roundedTotalCostUsd = round(totalCostUsd);
  const roundedTotalUsdcAmount = round(totalUsdcAmount);
  const sorted = [...buckets.values()]
    .sort((a, b) => {
      const byCost = b.total_cost_usd - a.total_cost_usd;
      if (byCost !== 0) return byCost;
      const byUsdc = b.total_usdc_amount - a.total_usdc_amount;
      if (byUsdc !== 0) return byUsdc;
      return a.key.localeCompare(b.key);
    })
    .slice(0, limit)
    .map((bucket) => ({
      key: bucket.key,
      dimension: bucket.dimension,
      events: bucket.events,
      total_cost_usd: round(bucket.total_cost_usd),
      total_usdc_amount: round(bucket.total_usdc_amount),
      percent_of_total_cost:
        roundedTotalCostUsd === 0 ? 0 : round((bucket.total_cost_usd / roundedTotalCostUsd) * 100),
      first_seen_at: bucket.first_seen_at,
      last_seen_at: bucket.last_seen_at
    }));

  return {
    dimension,
    total_events: totalEvents,
    total_cost_usd: roundedTotalCostUsd,
    total_usdc_amount: roundedTotalUsdcAmount,
    buckets: sorted
  };
}

export function formatCostAttribution(report: CostAttributionReport, label = "events"): string {
  const lines = [
    `SoulForge Cost Attribution — ${label}`,
    `Dimension: ${report.dimension}`,
    `Events: ${report.total_events}`,
    `USD: $${report.total_cost_usd.toFixed(6)}`,
    `USDC: ${report.total_usdc_amount.toFixed(6)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No cost events found.");
    return lines.join("\n");
  }

  lines.push("Top buckets:");
  for (const bucket of report.buckets) {
    const percent = bucket.percent_of_total_cost.toFixed(2);
    const window = bucket.first_seen_at === bucket.last_seen_at
      ? bucket.first_seen_at
      : `${bucket.first_seen_at ?? "?"} → ${bucket.last_seen_at ?? "?"}`;
    lines.push(
      `- ${bucket.key}: $${bucket.total_cost_usd.toFixed(6)} (${percent}%) / ${bucket.total_usdc_amount.toFixed(6)} USDC across ${bucket.events} event(s) [${window ?? "no timestamp"}]`
    );
  }

  return lines.join("\n");
}

function dimensionValue(event: ObservationEvent, dimension: CostAttributionDimension): string {
  switch (dimension) {
    case "name":
      return event.name;
    case "tool":
      return event.tool ?? "unknown-tool";
    case "soul_version":
      return event.soul_version ?? "unknown-soul";
    case "session_id":
      return event.session_id ?? "unknown-session";
    case "trace_id":
      return event.trace_id;
  }
}

function parseUsdcAmount(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return parsed;
}

function earlier(current: string | undefined, next: string): string {
  if (current === undefined) return next;
  return next < current ? next : current;
}

function later(current: string | undefined, next: string): string {
  if (current === undefined) return next;
  return next > current ? next : current;
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
