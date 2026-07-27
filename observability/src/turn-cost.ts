import type { ObservationEvent } from "./types.js";

export interface TurnCostOptions {
  readonly budgetUsd?: number | undefined;
  readonly limit?: number | undefined;
}

export interface TurnCostBucket {
  readonly trace_id: string;
  readonly session_id: string;
  readonly turn_id: string;
  readonly events: number;
  readonly total_cost_usd: number;
  readonly total_usdc_amount: number;
  readonly percent_of_total_cost: number;
  readonly over_budget: boolean;
  readonly first_seen_at?: string | undefined;
  readonly last_seen_at?: string | undefined;
  readonly names: readonly string[];
  readonly tools: readonly string[];
}

export interface TurnCostReport {
  readonly budget_usd?: number | undefined;
  readonly total_events: number;
  readonly total_cost_usd: number;
  readonly total_usdc_amount: number;
  readonly over_budget_turns: number;
  readonly buckets: readonly TurnCostBucket[];
}

interface MutableTurnBucket {
  trace_id: string;
  session_id: string;
  turn_id: string;
  events: number;
  total_cost_usd: number;
  total_usdc_amount: number;
  first_seen_at?: string | undefined;
  last_seen_at?: string | undefined;
  names: Set<string>;
  tools: Set<string>;
}

export function buildTurnCostReport(
  events: readonly ObservationEvent[],
  options: TurnCostOptions = {}
): TurnCostReport {
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  if (!Number.isFinite(limit) && limit !== Number.POSITIVE_INFINITY) {
    throw new Error("Turn cost limit must be a positive integer");
  }
  if (limit <= 0) {
    throw new Error("Turn cost limit must be a positive integer");
  }
  const budgetUsd = options.budgetUsd;
  if (budgetUsd !== undefined && (!Number.isFinite(budgetUsd) || budgetUsd < 0)) {
    throw new Error("Turn cost budget must be a non-negative finite number");
  }

  const buckets = new Map<string, MutableTurnBucket>();
  let totalEvents = 0;
  let totalCostUsd = 0;
  let totalUsdcAmount = 0;

  for (const event of events) {
    if (event.kind !== "cost") continue;
    const costUsd = event.cost_usd ?? 0;
    const usdcAmount = parseAmount(event.usdc_amount);
    if (costUsd === 0 && usdcAmount === 0) continue;

    const traceId = event.trace_id;
    const sessionId = event.session_id ?? "unknown-session";
    const turnId = event.turn_id ?? "unknown-turn";
    const key = `${traceId}\u0000${sessionId}\u0000${turnId}`;
    const bucket = buckets.get(key) ?? {
      trace_id: traceId,
      session_id: sessionId,
      turn_id: turnId,
      events: 0,
      total_cost_usd: 0,
      total_usdc_amount: 0,
      names: new Set<string>(),
      tools: new Set<string>()
    };

    bucket.events += 1;
    bucket.total_cost_usd += costUsd;
    bucket.total_usdc_amount += usdcAmount;
    bucket.first_seen_at = earlier(bucket.first_seen_at, event.at);
    bucket.last_seen_at = later(bucket.last_seen_at, event.at);
    bucket.names.add(event.name);
    if (event.tool !== undefined) bucket.tools.add(event.tool);
    buckets.set(key, bucket);

    totalEvents += 1;
    totalCostUsd += costUsd;
    totalUsdcAmount += usdcAmount;
  }

  const roundedTotalCostUsd = round(totalCostUsd);
  const sortedBuckets = [...buckets.values()]
    .map((bucket) => {
      const roundedCost = round(bucket.total_cost_usd);
      return {
        trace_id: bucket.trace_id,
        session_id: bucket.session_id,
        turn_id: bucket.turn_id,
        events: bucket.events,
        total_cost_usd: roundedCost,
        total_usdc_amount: round(bucket.total_usdc_amount),
        percent_of_total_cost: roundedTotalCostUsd === 0 ? 0 : round((bucket.total_cost_usd / roundedTotalCostUsd) * 100),
        over_budget: budgetUsd === undefined ? false : roundedCost > budgetUsd,
        first_seen_at: bucket.first_seen_at,
        last_seen_at: bucket.last_seen_at,
        names: [...bucket.names].sort(),
        tools: [...bucket.tools].sort()
      } satisfies TurnCostBucket;
    })
    .sort((a, b) => {
      const byCost = b.total_cost_usd - a.total_cost_usd;
      if (byCost !== 0) return byCost;
      const byTrace = a.trace_id.localeCompare(b.trace_id);
      if (byTrace !== 0) return byTrace;
      return a.turn_id.localeCompare(b.turn_id);
    });

  const visibleBuckets = sortedBuckets.slice(0, limit);

  return {
    budget_usd: budgetUsd,
    total_events: totalEvents,
    total_cost_usd: roundedTotalCostUsd,
    total_usdc_amount: round(totalUsdcAmount),
    over_budget_turns: sortedBuckets.filter((bucket) => bucket.over_budget).length,
    buckets: visibleBuckets
  };
}

export function formatTurnCostReport(report: TurnCostReport, label = "events"): string {
  const lines = [
    `SoulForge Turn Cost — ${label}`,
    `Events: ${String(report.total_events)}`,
    `USD: $${report.total_cost_usd.toFixed(6)}`,
    `USDC: ${report.total_usdc_amount.toFixed(6)}`,
    report.budget_usd === undefined
      ? "Budget: none"
      : `Budget: $${report.budget_usd.toFixed(6)} per turn (${String(report.over_budget_turns)} over)`
  ];

  if (report.buckets.length === 0) {
    lines.push("No turn cost events found.");
    return lines.join("\n");
  }

  lines.push("Top turns:");
  for (const bucket of report.buckets) {
    const status = bucket.over_budget ? "OVER" : "ok";
    const tools = bucket.tools.length > 0 ? bucket.tools.join(",") : "no-tools";
    const names = bucket.names.join(",");
    const window = bucket.first_seen_at === bucket.last_seen_at
      ? bucket.first_seen_at
      : `${bucket.first_seen_at ?? "?"} → ${bucket.last_seen_at ?? "?"}`;
    lines.push(
      `- ${bucket.trace_id}/${bucket.session_id}/${bucket.turn_id}: $${bucket.total_cost_usd.toFixed(6)} (${bucket.percent_of_total_cost.toFixed(2)}%, ${status}) across ${String(bucket.events)} event(s); tools=${tools}; names=${names}; ${window ?? "no timestamp"}`
    );
  }

  return lines.join("\n");
}

function parseAmount(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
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
