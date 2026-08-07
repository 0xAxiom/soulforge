import { describe, expect, it } from "vitest";
import { detectLatencyRegressions, formatLatencyRegressions } from "./latency-regression.js";
import type { ObservationEvent } from "./types.js";

const now = "2026-08-07T19:00:00.000Z";
const baseEvent = {
  trace_id: "trace-latency-regression",
  session_id: "session-a",
  kind: "latency" as const,
  name: "agent.turn",
  ok: true,
  at: "2026-08-07T18:30:00.000Z"
};

describe("detectLatencyRegressions", () => {
  it("flags buckets whose recent p95 is slower than baseline", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-07T12:10:00.000Z", duration_ms: 100 },
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-07T12:20:00.000Z", duration_ms: 120 },
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-07T18:10:00.000Z", duration_ms: 400 },
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-07T18:20:00.000Z", duration_ms: 420 },
      { ...baseEvent, tool: "registry-scanner", at: "2026-08-07T12:30:00.000Z", duration_ms: 200 },
      { ...baseEvent, tool: "registry-scanner", at: "2026-08-07T18:30:00.000Z", duration_ms: 220 }
    ];

    const report = detectLatencyRegressions(events, { now, minSamples: 2, thresholdRatio: 2, minDeltaMs: 100 });

    expect(report.regression_count).toBe(1);
    expect(report.buckets[0]).toMatchObject({
      key: "wallet-profiler",
      baseline_p95_ms: 120,
      recent_p95_ms: 420,
      delta_ms: 300,
      ratio: 3.5
    });
  });

  it("preserves stable unknown buckets and excludes malformed timestamps from windows", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: undefined, at: "2026-08-07T12:10:00.000Z", duration_ms: 90 },
      { ...baseEvent, tool: undefined, at: "2026-08-07T12:20:00.000Z", duration_ms: 100 },
      { ...baseEvent, tool: undefined, at: "2026-08-07T18:10:00.000Z", duration_ms: 260 },
      { ...baseEvent, tool: undefined, at: "2026-08-07T18:20:00.000Z", duration_ms: 280 },
      { ...baseEvent, tool: "bad-clock", at: "not-a-date", duration_ms: 999 }
    ];

    const report = detectLatencyRegressions(events, { now, minSamples: 2, thresholdRatio: 2, minDeltaMs: 100 });

    expect(report.malformed_timestamp_count).toBe(1);
    expect(report.buckets[0]?.key).toBe("unknown-tool");
  });

  it("sorts regressions deterministically and preserves omitted counts when limited", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: "slow-b", at: "2026-08-07T12:01:00.000Z", duration_ms: 100 },
      { ...baseEvent, tool: "slow-b", at: "2026-08-07T12:10:00.000Z", duration_ms: 100 },
      { ...baseEvent, tool: "slow-b", at: "2026-08-07T18:01:00.000Z", duration_ms: 300 },
      { ...baseEvent, tool: "slow-b", at: "2026-08-07T18:10:00.000Z", duration_ms: 300 },
      { ...baseEvent, tool: "slow-a", at: "2026-08-07T12:20:00.000Z", duration_ms: 100 },
      { ...baseEvent, tool: "slow-a", at: "2026-08-07T12:30:00.000Z", duration_ms: 100 },
      { ...baseEvent, tool: "slow-a", at: "2026-08-07T18:20:00.000Z", duration_ms: 300 },
      { ...baseEvent, tool: "slow-a", at: "2026-08-07T18:30:00.000Z", duration_ms: 300 }
    ];

    const report = detectLatencyRegressions(events, { now, minSamples: 2, thresholdRatio: 2, minDeltaMs: 100, limit: 1 });

    expect(report.regression_count).toBe(2);
    expect(report.omitted_regression_count).toBe(1);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["slow-a"]);
  });

  it("fails closed for invalid windows and limits", () => {
    expect(() => detectLatencyRegressions([], { now: "bad-date" })).toThrow(/now/);
    expect(() => detectLatencyRegressions([], { recentWindowMs: 0 })).toThrow(/recentWindowMs/);
    expect(() => detectLatencyRegressions([], { baselineWindowMs: 0 })).toThrow(/baselineWindowMs/);
    expect(() => detectLatencyRegressions([], { minSamples: 0 })).toThrow(/minSamples/);
    expect(() => detectLatencyRegressions([], { thresholdRatio: 1 })).toThrow(/thresholdRatio/);
    expect(() => detectLatencyRegressions([], { limit: 0 })).toThrow(/limit/);
  });
});

describe("formatLatencyRegressions", () => {
  it("renders an operator-facing regression summary", () => {
    const report = detectLatencyRegressions([
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-07T12:10:00.000Z", duration_ms: 100 },
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-07T12:20:00.000Z", duration_ms: 100 },
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-07T18:10:00.000Z", duration_ms: 300 },
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-07T18:20:00.000Z", duration_ms: 300 }
    ], { now, minSamples: 2, thresholdRatio: 2, minDeltaMs: 100 });

    const text = formatLatencyRegressions(report, "demo");

    expect(text).toContain("SoulForge Latency Regressions — demo");
    expect(text).toContain("wallet-profiler");
  });
});
