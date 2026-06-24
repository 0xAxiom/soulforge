import { describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import {
  BudgetError,
  BudgetGuard,
  computeBudgetStatus,
  loadBudgetStatus,
} from "./budget.js";
import { MemoryObservabilitySink } from "./jsonl.js";
import type { ObservationEvent } from "./types.js";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function costEvent(cost_usd: number): ObservationEvent {
  return {
    trace_id: "t1",
    kind: "cost",
    name: "test.cost",
    ok: true,
    at: new Date().toISOString(),
    cost_usd,
  };
}

function latencyEvent(): ObservationEvent {
  return {
    trace_id: "t1",
    kind: "latency",
    name: "test.latency",
    ok: true,
    at: new Date().toISOString(),
    duration_ms: 42,
  };
}

// ─── computeBudgetStatus ──────────────────────────────────────────────────────

describe("computeBudgetStatus", () => {
  it("returns ok with zero spend when no events", () => {
    const s = computeBudgetStatus([], 1.0);
    expect(s.health).toBe("ok");
    expect(s.spent_usd).toBe(0);
    expect(s.remaining_usd).toBe(1.0);
    expect(s.pct_used).toBe(0);
    expect(s.cost_event_count).toBe(0);
  });

  it("sums only cost events with numeric cost_usd", () => {
    const events: ObservationEvent[] = [
      costEvent(0.10),
      latencyEvent(),        // non-cost — ignored
      costEvent(0.05),
    ];
    const s = computeBudgetStatus(events, 1.0);
    expect(s.spent_usd).toBeCloseTo(0.15);
    expect(s.cost_event_count).toBe(2);
    expect(s.health).toBe("ok");
  });

  it("transitions to at_risk at 80% usage", () => {
    const s = computeBudgetStatus([costEvent(0.80)], 1.0);
    expect(s.health).toBe("at_risk");
    expect(s.pct_used).toBeCloseTo(80);
  });

  it("transitions to over when spent >= cap", () => {
    const s = computeBudgetStatus([costEvent(1.0)], 1.0);
    expect(s.health).toBe("over");
    expect(s.remaining_usd).toBe(0);
  });

  it("over budget: remaining is negative", () => {
    const s = computeBudgetStatus([costEvent(1.5)], 1.0);
    expect(s.health).toBe("over");
    expect(s.remaining_usd).toBeCloseTo(-0.5);
    expect(s.pct_used).toBeCloseTo(150);
  });

  it("throws on negative cap", () => {
    expect(() => computeBudgetStatus([], -1)).toThrow(RangeError);
  });

  it("handles zero cap with zero spend → ok, pct 0", () => {
    const s = computeBudgetStatus([], 0);
    expect(s.health).toBe("ok");
    expect(s.pct_used).toBe(0);
  });
});

// ─── loadBudgetStatus ─────────────────────────────────────────────────────────

describe("loadBudgetStatus", () => {
  it("returns zero-spend ok status for a missing file", () => {
    const s = loadBudgetStatus("/tmp/nonexistent-soulforge-test.jsonl", 1.0);
    expect(s.health).toBe("ok");
    expect(s.spent_usd).toBe(0);
  });

  it("reads a real JSONL file and computes status", () => {
    const path = join(tmpdir(), `soulforge-budget-test-${Date.now()}.jsonl`);
    const events: ObservationEvent[] = [costEvent(0.30), costEvent(0.20)];
    writeFileSync(path, events.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");

    const s = loadBudgetStatus(path, 1.0);
    expect(s.spent_usd).toBeCloseTo(0.50);
    expect(s.health).toBe("ok");
    expect(s.cost_event_count).toBe(2);
  });
});

// ─── BudgetGuard ──────────────────────────────────────────────────────────────

describe("BudgetGuard", () => {
  it("forwards events to inner sink when under budget", () => {
    const inner = new MemoryObservabilitySink();
    const guard = new BudgetGuard(inner, 1.0, "block");

    guard.emit(costEvent(0.10));
    guard.emit(latencyEvent());

    expect(inner.read()).toHaveLength(2);
    expect(guard.currentStatus().health).toBe("ok");
  });

  it("forwards non-cost events regardless of budget state", () => {
    const inner = new MemoryObservabilitySink();
    const guard = new BudgetGuard(inner, 0.0, "block");

    guard.emit(latencyEvent());

    expect(inner.read()).toHaveLength(1);
  });

  it("transitions health to at_risk when 80% used", () => {
    const inner = new MemoryObservabilitySink();
    const guard = new BudgetGuard(inner, 1.0, "warn");

    guard.emit(costEvent(0.80));
    expect(guard.currentStatus().health).toBe("at_risk");
  });

  it("block policy: throws BudgetError and does not forward event", () => {
    const inner = new MemoryObservabilitySink();
    const guard = new BudgetGuard(inner, 0.10, "block");

    guard.emit(costEvent(0.05)); // ok: 0.05 total

    expect(() => guard.emit(costEvent(0.10))).toThrow(BudgetError);

    // Blocked event must not have been forwarded
    const forwarded = inner.read();
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0]?.cost_usd).toBe(0.05);
  });

  it("warn policy: logs to stderr but still forwards the over-budget event", () => {
    const inner = new MemoryObservabilitySink();
    const guard = new BudgetGuard(inner, 0.05, "warn");

    guard.emit(costEvent(0.10)); // over, but warn only

    // Event IS forwarded in warn mode
    expect(inner.read()).toHaveLength(1);
    expect(guard.currentStatus().health).toBe("over");
  });

  it("currentStatus reflects running total", () => {
    const inner = new MemoryObservabilitySink();
    const guard = new BudgetGuard(inner, 1.0, "block");

    guard.emit(costEvent(0.25));
    guard.emit(costEvent(0.25));

    const s = guard.currentStatus();
    expect(s.spent_usd).toBeCloseTo(0.50);
    expect(s.remaining_usd).toBeCloseTo(0.50);
    expect(s.pct_used).toBeCloseTo(50);
    expect(s.cost_event_count).toBe(2);
  });

  it("throws on negative cap", () => {
    const inner = new MemoryObservabilitySink();
    expect(() => new BudgetGuard(inner, -1)).toThrow(RangeError);
  });

  it("BudgetError carries the status at time of violation", () => {
    const inner = new MemoryObservabilitySink();
    const guard = new BudgetGuard(inner, 0.10, "block");

    guard.emit(costEvent(0.05));

    let caught: BudgetError | null = null;
    try {
      guard.emit(costEvent(0.10));
    } catch (e) {
      if (e instanceof BudgetError) caught = e;
    }

    expect(caught).not.toBeNull();
    expect(caught?.status.health).toBe("over");
    expect(caught?.status.cap_usd).toBe(0.10);
    expect(caught?.status.spent_usd).toBeCloseTo(0.15);
  });
});
