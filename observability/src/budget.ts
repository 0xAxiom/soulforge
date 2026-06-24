/**
 * observability/src/budget.ts — Spending budget watcher and guard.
 *
 * The CostLedger records costs but nothing enforces or warns against a cap.
 * This module fills that gap with three primitives:
 *
 *   computeBudgetStatus(events, capUsd) → BudgetStatus
 *     Pure function. Sums cost_usd from cost events and computes spend vs cap.
 *
 *   loadBudgetStatus(jsonlPath, capUsd) → BudgetStatus
 *     Convenience: reads a JSONL observability file and returns current status.
 *     Returns "ok" status with zero spend if the file does not exist yet.
 *
 *   BudgetGuard — ObservabilitySink wrapper
 *     Wraps any sink. On each cost event, checks the running total against
 *     capUsd before forwarding. "warn" policy logs to stderr; "block" policy
 *     throws BudgetError and does NOT forward the event.
 *
 * Usage pattern (pre-run gate):
 *   const status = loadBudgetStatus(todayPath, 0.50);
 *   if (status.status === "over") process.exit(1);
 *
 * Usage pattern (live guard):
 *   const guard = new BudgetGuard(new JsonlObservabilitySink(path), 0.50, "block");
 *   new CostLedger(guard).record({ trace_id, name, cost_usd: 0.01 });
 */

import { readFileSync } from "node:fs";
import { readJsonlEvents } from "./jsonl.js";
import type { ObservationEvent, ObservabilitySink } from "./types.js";

// ─── Public types ─────────────────────────────────────────────────────────────

/** Three-tier health signal. */
export type BudgetHealth = "ok" | "at_risk" | "over";

export interface BudgetStatus {
  readonly cap_usd: number;
  /** Total USD spent across all cost events. */
  readonly spent_usd: number;
  /** cap_usd − spent_usd; negative when over budget. */
  readonly remaining_usd: number;
  /** 0–100 (can exceed 100 when over budget). */
  readonly pct_used: number;
  readonly health: BudgetHealth;
  /** Number of cost events that contributed to spent_usd. */
  readonly cost_event_count: number;
}

/** What BudgetGuard does when the cap is exceeded. */
export type BudgetPolicy = "warn" | "block";

// ─── Errors ───────────────────────────────────────────────────────────────────

export class BudgetError extends Error {
  constructor(readonly status: BudgetStatus) {
    super(
      `Budget exceeded: $${status.spent_usd.toFixed(6)} spent vs $${status.cap_usd.toFixed(6)} cap`,
    );
    this.name = "BudgetError";
  }
}

// ─── Constants ────────────────────────────────────────────────────────────────

/** Fraction of cap at which health transitions to "at_risk". */
const AT_RISK_FRACTION = 0.8;

// ─── Pure computation ─────────────────────────────────────────────────────────

/**
 * Compute budget status from a set of observability events.
 * Only events with `kind === "cost"` and a numeric `cost_usd` field are counted.
 *
 * @param events - Observability events (typically from readJsonlEvents)
 * @param capUsd - Spending cap in USD
 */
export function computeBudgetStatus(
  events: readonly ObservationEvent[],
  capUsd: number,
): BudgetStatus {
  if (capUsd < 0) throw new RangeError(`capUsd must be ≥ 0, got ${capUsd}`);

  let spent_usd = 0;
  let cost_event_count = 0;

  for (const e of events) {
    if (e.kind === "cost" && typeof e.cost_usd === "number") {
      spent_usd += e.cost_usd;
      cost_event_count++;
    }
  }

  const remaining_usd = capUsd - spent_usd;
  const pct_used = capUsd > 0 ? (spent_usd / capUsd) * 100 : spent_usd > 0 ? Infinity : 0;

  let health: BudgetHealth = "ok";
  if (spent_usd >= capUsd && capUsd > 0) {
    health = "over";
  } else if (capUsd > 0 && spent_usd / capUsd >= AT_RISK_FRACTION) {
    health = "at_risk";
  }

  return {
    cap_usd: capUsd,
    spent_usd,
    remaining_usd,
    pct_used,
    health,
    cost_event_count,
  };
}

// ─── File convenience ─────────────────────────────────────────────────────────

/**
 * Read a JSONL observability file and return budget status.
 * If the file does not exist, returns a zero-spend "ok" status.
 *
 * @param jsonlPath - Path to a JSONL observability file
 * @param capUsd - Spending cap in USD
 */
export function loadBudgetStatus(jsonlPath: string, capUsd: number): BudgetStatus {
  let raw: string;
  try {
    raw = readFileSync(jsonlPath, "utf8");
  } catch (err) {
    const code = err instanceof Error && "code" in err ? (err as NodeJS.ErrnoException).code : null;
    if (code === "ENOENT") {
      return computeBudgetStatus([], capUsd);
    }
    throw err;
  }
  return computeBudgetStatus(readJsonlEvents(raw), capUsd);
}

// ─── BudgetGuard sink ─────────────────────────────────────────────────────────

/**
 * Wraps any ObservabilitySink with budget enforcement.
 *
 * On each emitted event, if it's a cost event that pushes the running total
 * over `capUsd`:
 *  - "warn" policy: logs to stderr and forwards the event
 *  - "block" policy: throws BudgetError and does NOT forward the event
 *
 * Non-cost events are always forwarded without spending checks.
 */
export class BudgetGuard implements ObservabilitySink {
  private _spent_usd = 0;
  private _cost_event_count = 0;

  constructor(
    private readonly inner: ObservabilitySink,
    private readonly capUsd: number,
    private readonly policy: BudgetPolicy = "block",
  ) {
    if (capUsd < 0) throw new RangeError(`capUsd must be ≥ 0, got ${capUsd}`);
  }

  emit(event: ObservationEvent): void {
    if (event.kind === "cost" && typeof event.cost_usd === "number") {
      this._spent_usd += event.cost_usd;
      this._cost_event_count++;

      if (this._spent_usd > this.capUsd) {
        const status = this.currentStatus();
        if (this.policy === "block") {
          // Do not forward; throw so the caller knows the event was dropped.
          throw new BudgetError(status);
        }
        // warn: log then fall through to forward the event
        console.error(
          `[BudgetGuard] WARN budget over — $${this._spent_usd.toFixed(6)} > $${this.capUsd.toFixed(6)} cap`,
        );
      }
    }

    this.inner.emit(event);
  }

  /** Current in-memory spend status. Does not read any files. */
  currentStatus(): BudgetStatus {
    const pct_used =
      this.capUsd > 0 ? (this._spent_usd / this.capUsd) * 100 : this._spent_usd > 0 ? Infinity : 0;

    let health: BudgetHealth = "ok";
    if (this._spent_usd >= this.capUsd && this.capUsd > 0) {
      health = "over";
    } else if (this.capUsd > 0 && this._spent_usd / this.capUsd >= AT_RISK_FRACTION) {
      health = "at_risk";
    }

    return {
      cap_usd: this.capUsd,
      spent_usd: this._spent_usd,
      remaining_usd: this.capUsd - this._spent_usd,
      pct_used,
      health,
      cost_event_count: this._cost_event_count,
    };
  }
}
