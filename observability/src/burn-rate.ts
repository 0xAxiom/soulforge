import type { ObservationEvent } from "./types.js";
import { computeBudgetStatus, type BudgetHealth } from "./budget.js";

export interface BurnRateOptions {
  /** Rolling window in hours. Default: 24. */
  readonly windowHours?: number | undefined;
  /** Evaluation time. Defaults to current time. Useful for deterministic tests. */
  readonly now?: string | Date | undefined;
}

export interface BurnRateReport {
  readonly cap_usd: number;
  readonly spent_usd: number;
  readonly remaining_usd: number;
  readonly pct_used: number;
  readonly health: BudgetHealth;
  readonly cost_event_count: number;
  readonly window_hours: number;
  readonly window_started_at: string;
  readonly window_ended_at: string;
  readonly window_cost_usd: number;
  readonly window_event_count: number;
  readonly burn_rate_usd_per_hour: number;
  readonly projected_exhaustion_at: string | null;
  readonly hours_until_exhaustion: number | null;
}

/**
 * Forecast when a USD budget will be exhausted from recent cost telemetry.
 *
 * Only `kind === "cost"` events with numeric `cost_usd` and parseable `at`
 * timestamps contribute to the rolling burn-rate window. Total spent still uses
 * all cost events via `computeBudgetStatus`, so malformed timestamps do not hide
 * spend from the cap calculation.
 */
export function forecastBurnRate(
  events: readonly ObservationEvent[],
  capUsd: number,
  options: BurnRateOptions = {},
): BurnRateReport {
  const windowHours = options.windowHours ?? 24;
  if (!Number.isFinite(windowHours) || windowHours <= 0) {
    throw new RangeError(`windowHours must be a positive number, got ${String(windowHours)}`);
  }

  const now = normalizeDate(options.now ?? new Date(), "now");
  const windowStart = new Date(now.getTime() - windowHours * 60 * 60 * 1000);
  const status = computeBudgetStatus(events, capUsd);

  let windowCostUsd = 0;
  let windowEventCount = 0;

  for (const event of events) {
    if (event.kind !== "cost" || typeof event.cost_usd !== "number") continue;
    const at = parseEventDate(event.at);
    if (at === null) continue;
    if (at >= windowStart && at <= now) {
      windowCostUsd += event.cost_usd;
      windowEventCount += 1;
    }
  }

  const burnRateUsdPerHour = round(windowCostUsd / windowHours);
  const hoursUntilExhaustion =
    status.remaining_usd > 0 && burnRateUsdPerHour > 0
      ? round(status.remaining_usd / burnRateUsdPerHour)
      : null;
  const projectedExhaustionAt =
    hoursUntilExhaustion === null
      ? null
      : new Date(now.getTime() + hoursUntilExhaustion * 60 * 60 * 1000).toISOString();

  return {
    cap_usd: round(status.cap_usd),
    spent_usd: round(status.spent_usd),
    remaining_usd: round(status.remaining_usd),
    pct_used: round(status.pct_used),
    health: status.health,
    cost_event_count: status.cost_event_count,
    window_hours: windowHours,
    window_started_at: windowStart.toISOString(),
    window_ended_at: now.toISOString(),
    window_cost_usd: round(windowCostUsd),
    window_event_count: windowEventCount,
    burn_rate_usd_per_hour: burnRateUsdPerHour,
    projected_exhaustion_at: projectedExhaustionAt,
    hours_until_exhaustion: hoursUntilExhaustion,
  };
}

export function formatBurnRate(report: BurnRateReport, label = "events"): string {
  const lines = [
    `SoulForge Budget Burn Rate — ${label}`,
    `Spent: $${report.spent_usd.toFixed(6)} / $${report.cap_usd.toFixed(6)} (${report.pct_used.toFixed(2)}%, ${report.health})`,
    `Window: ${report.window_hours}h · $${report.window_cost_usd.toFixed(6)} across ${report.window_event_count} event(s)`,
    `Rate: $${report.burn_rate_usd_per_hour.toFixed(6)} / hour`,
  ];

  if (report.projected_exhaustion_at === null) {
    lines.push("Projection: no exhaustion forecast from current window.");
  } else {
    lines.push(
      `Projection: cap exhausted around ${report.projected_exhaustion_at} (${report.hours_until_exhaustion?.toFixed(2)}h remaining)`,
    );
  }

  return lines.join("\n");
}

function normalizeDate(value: string | Date, label: string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid ${label} timestamp: ${String(value)}`);
  return date;
}

function parseEventDate(value: string): Date | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function round(value: number): number {
  if (!Number.isFinite(value)) return value;
  return Math.round(value * 1_000_000) / 1_000_000;
}
