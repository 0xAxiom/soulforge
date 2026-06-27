import { describe, expect, it } from "vitest";
import { buildLatencyDashboard, formatLatencyDashboard } from "./latency-dashboard.js";
import type { ObservationEvent } from "./types.js";

function makeEvent(overrides: Partial<ObservationEvent>): ObservationEvent {
  return {
    trace_id: "trace-1",
    session_id: "session-1",
    kind: "latency",
    name: "agent.turn",
    ok: true,
    at: "2026-06-26T19:00:00.000Z",
    duration_ms: 100,
    ...overrides
  };
}

describe("buildLatencyDashboard", () => {
  it("groups latency by tool and sorts slowest p95 first", () => {
    const events = [
      makeEvent({ tool: "fast", duration_ms: 40 }),
      makeEvent({ tool: "fast", duration_ms: 45 }),
      makeEvent({ tool: "slow", duration_ms: 400 }),
      makeEvent({ tool: "slow", duration_ms: 900 }),
      makeEvent({ kind: "cost", name: "model.tokens", cost_usd: 0.01, duration_ms: undefined })
    ];

    const report = buildLatencyDashboard(events, { dimension: "tool" });

    expect(report.total_events).toBe(4);
    expect(report.buckets).toHaveLength(2);
    expect(report.buckets[0]?.key).toBe("slow");
    expect(report.buckets[0]?.p95_ms).toBe(900);
    expect(report.buckets[1]?.key).toBe("fast");
  });

  it("counts SLO violations and failed latency events", () => {
    const events = [
      makeEvent({ name: "agent.turn", duration_ms: 100, ok: true }),
      makeEvent({ name: "agent.turn", duration_ms: 250, ok: false }),
      makeEvent({ name: "agent.turn", duration_ms: 300, ok: true })
    ];

    const report = buildLatencyDashboard(events, { sloMs: 200 });

    expect(report.failures).toBe(1);
    expect(report.slo_violations).toBe(2);
    expect(report.buckets[0]?.slo_violation_rate).toBeCloseTo(66.67, 2);
  });

  it("can exclude failed latency events from the dashboard", () => {
    const events = [
      makeEvent({ duration_ms: 100, ok: true }),
      makeEvent({ duration_ms: 1000, ok: false })
    ];

    const report = buildLatencyDashboard(events, { includeFailures: false });

    expect(report.total_events).toBe(1);
    expect(report.failures).toBe(0);
    expect(report.buckets[0]?.max_ms).toBe(100);
  });

  it("validates options", () => {
    expect(() => buildLatencyDashboard([], { limit: 0 })).toThrow("positive integer");
    expect(() => buildLatencyDashboard([], { sloMs: -1 })).toThrow("non-negative");
  });
});

describe("formatLatencyDashboard", () => {
  it("prints a human-readable latency dashboard", () => {
    const report = buildLatencyDashboard([
      makeEvent({ tool: "wallet-profiler", duration_ms: 150 }),
      makeEvent({ tool: "wallet-profiler", duration_ms: 300 })
    ], { dimension: "tool", sloMs: 200 });

    const output = formatLatencyDashboard(report, "demo");

    expect(output).toContain("SoulForge Latency Dashboard — demo");
    expect(output).toContain("wallet-profiler");
    expect(output).toContain("p95=300ms");
    expect(output).toContain("slo_violations=1");
  });
});
