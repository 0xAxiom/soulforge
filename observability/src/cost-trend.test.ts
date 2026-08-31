import { describe, expect, it } from "vitest";
import { buildCostTrendReport, formatCostTrendReport } from "./cost-trend.js";
import type { ObservationEvent } from "./types.js";

const now = "2026-08-30T20:00:00.000Z";

function costEvent(overrides: Partial<ObservationEvent>): ObservationEvent {
  return {
    trace_id: "trace-cost-trend",
    session_id: "session-a",
    turn_id: "turn-1",
    kind: "cost",
    name: "model.tokens",
    ok: true,
    at: "2026-08-30T19:30:00.000Z",
    cost_usd: 0.01,
    tool: "planner",
    ...overrides
  };
}

describe("buildCostTrendReport", () => {
  it("compares current and previous cost windows by dimension", () => {
    const report = buildCostTrendReport([
      costEvent({ tool: "planner", cost_usd: 0.02, at: "2026-08-30T19:10:00.000Z" }),
      costEvent({ tool: "planner", cost_usd: 0.03, at: "2026-08-30T19:20:00.000Z", ok: false }),
      costEvent({ tool: "planner", cost_usd: 0.01, at: "2026-08-30T18:30:00.000Z" }),
      costEvent({ tool: "retriever", cost_usd: 0.04, at: "2026-08-30T18:15:00.000Z" }),
      costEvent({ tool: "retriever", cost_usd: 0.005, at: "2026-08-30T19:40:00.000Z" })
    ], { now, windowMs: 60 * 60 * 1000 });

    expect(report.current_cost_usd).toBe(0.055);
    expect(report.previous_cost_usd).toBe(0.05);
    expect(report.delta_cost_usd).toBe(0.005);
    expect(report.buckets[0]).toMatchObject({
      key: "planner",
      current_cost_usd: 0.05,
      previous_cost_usd: 0.01,
      delta_cost_usd: 0.04,
      change_ratio: 5,
      current_events: 2,
      current_success_count: 1,
      current_failure_count: 1
    });
  });

  it("marks new spend buckets and filters low current spend", () => {
    const report = buildCostTrendReport([
      costEvent({ tool: "new-tool", cost_usd: 0.05, at: "2026-08-30T19:10:00.000Z" }),
      costEvent({ tool: "tiny-tool", cost_usd: 0.001, at: "2026-08-30T19:15:00.000Z" })
    ], { now, minCurrentCostUsd: 0.01 });

    expect(report.bucket_count).toBe(1);
    expect(report.buckets[0]?.key).toBe("new-tool");
    expect(report.buckets[0]?.change_ratio).toBeNull();
  });

  it("tracks malformed, ignored, and outside-window cost events", () => {
    const report = buildCostTrendReport([
      costEvent({ at: "bad-clock", cost_usd: 0.02 }),
      costEvent({ at: "2026-08-30T19:15:00.000Z", cost_usd: 0 }),
      costEvent({ at: "2026-08-30T17:59:59.000Z", cost_usd: 0.02 }),
      costEvent({ kind: "latency", duration_ms: 42, cost_usd: 99 }),
      costEvent({ tool: undefined, at: "2026-08-30T19:20:00.000Z", cost_usd: 0.03 })
    ], { now });

    expect(report.malformed_timestamp_count).toBe(1);
    expect(report.ignored_cost_event_count).toBe(1);
    expect(report.outside_window_count).toBe(1);
    expect(report.buckets[0]?.key).toBe("unknown-tool");
  });

  it("preserves deterministic limiting and fails closed for bad options", () => {
    const report = buildCostTrendReport([
      costEvent({ tool: "beta", cost_usd: 0.02, at: "2026-08-30T19:10:00.000Z" }),
      costEvent({ tool: "alpha", cost_usd: 0.03, at: "2026-08-30T19:11:00.000Z" }),
      costEvent({ tool: "gamma", cost_usd: 0.04, at: "2026-08-30T19:12:00.000Z" })
    ], { now, limit: 2 });

    expect(report.bucket_count).toBe(3);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["gamma", "alpha"]);
    expect(() => buildCostTrendReport([], { now: "bad" })).toThrow(/now/);
    expect(() => buildCostTrendReport([], { windowMs: 0 })).toThrow(/windowMs/);
    expect(() => buildCostTrendReport([], { limit: 0 })).toThrow(/limit/);
    expect(() => buildCostTrendReport([], { minCurrentCostUsd: -1 })).toThrow(/non-negative/);
  });
});

describe("formatCostTrendReport", () => {
  it("renders an operator-facing cost trend summary", () => {
    const report = buildCostTrendReport([
      costEvent({ tool: "wallet-profiler", cost_usd: 0.04, at: "2026-08-30T19:10:00.000Z" })
    ], { now });

    const output = formatCostTrendReport(report, "demo.jsonl");

    expect(output).toContain("SoulForge Cost Trend — demo.jsonl");
    expect(output).toContain("wallet-profiler");
    expect(output).toContain("change=new");
  });
});
