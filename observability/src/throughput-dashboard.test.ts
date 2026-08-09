import { describe, expect, it } from "vitest";
import { buildThroughputDashboard, formatThroughputDashboard } from "./throughput-dashboard.js";
import type { ObservationEvent } from "./types.js";

const now = "2026-08-09T19:00:00.000Z";
const baseEvent = {
  trace_id: "trace-throughput",
  session_id: "session-a",
  kind: "tool_call" as const,
  name: "tool.invoke",
  ok: true,
  at: "2026-08-09T18:30:00.000Z"
};

describe("buildThroughputDashboard", () => {
  it("groups in-window events by dimension and computes rates", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-09T18:10:00.000Z" },
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-09T18:20:00.000Z", ok: false },
      { ...baseEvent, tool: "registry-scanner", at: "2026-08-09T18:40:00.000Z" },
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-09T17:59:59.000Z" }
    ];

    const report = buildThroughputDashboard(events, { now, windowMs: 60 * 60 * 1000 });

    expect(report.event_count).toBe(3);
    expect(report.outside_window_count).toBe(1);
    expect(report.buckets[0]).toMatchObject({
      key: "wallet-profiler",
      event_count: 2,
      success_count: 1,
      failure_count: 1,
      events_per_minute: 0.033,
      failure_rate: 0.5
    });
  });

  it("preserves stable unknown buckets and malformed timestamp counts", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: undefined, at: "2026-08-09T18:10:00.000Z" },
      { ...baseEvent, tool: "bad-clock", at: "not-a-date" }
    ];

    const report = buildThroughputDashboard(events, { now });

    expect(report.malformed_timestamp_count).toBe(1);
    expect(report.buckets[0]?.key).toBe("unknown-tool");
  });

  it("sorts deterministically and preserves omitted bucket counts", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: "beta", at: "2026-08-09T18:10:00.000Z", ok: true },
      { ...baseEvent, tool: "alpha", at: "2026-08-09T18:11:00.000Z", ok: true },
      { ...baseEvent, tool: "gamma", at: "2026-08-09T18:12:00.000Z", ok: false },
      { ...baseEvent, tool: "gamma", at: "2026-08-09T18:13:00.000Z", ok: true }
    ];

    const report = buildThroughputDashboard(events, { now, limit: 2 });

    expect(report.bucket_count).toBe(3);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["gamma", "alpha"]);
  });

  it("fails closed for invalid clocks, windows, and limits", () => {
    expect(() => buildThroughputDashboard([], { now: "bad-date" })).toThrow(/now/);
    expect(() => buildThroughputDashboard([], { windowMs: 0 })).toThrow(/windowMs/);
    expect(() => buildThroughputDashboard([], { limit: 0 })).toThrow(/limit/);
  });
});

describe("formatThroughputDashboard", () => {
  it("renders an operator-facing throughput summary", () => {
    const report = buildThroughputDashboard([
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-09T18:10:00.000Z" }
    ], { now });

    const text = formatThroughputDashboard(report, "demo");

    expect(text).toContain("SoulForge Throughput Dashboard — demo");
    expect(text).toContain("wallet-profiler");
  });
});
