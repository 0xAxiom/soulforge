import { describe, expect, it } from "vitest";
import { buildAvailabilitySloReport, formatAvailabilitySloReport } from "./availability-slo.js";
import type { ObservationEvent } from "./types.js";

const now = "2026-08-24T19:00:00.000Z";
const baseEvent = {
  trace_id: "trace-slo",
  session_id: "session-a",
  kind: "tool_call" as const,
  name: "tool.invoke",
  ok: true,
  at: "2026-08-24T18:30:00.000Z"
};

describe("buildAvailabilitySloReport", () => {
  it("groups events and marks success-rate breaches", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-24T18:10:00.000Z" },
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-24T18:11:00.000Z", ok: false },
      { ...baseEvent, tool: "registry-scanner", at: "2026-08-24T18:12:00.000Z" },
      { ...baseEvent, tool: "old-tool", at: "2026-08-24T17:59:59.000Z", ok: false }
    ];

    const report = buildAvailabilitySloReport(events, { now, windowMs: 60 * 60 * 1000, targetSuccessRate: 0.9 });

    expect(report.event_count).toBe(3);
    expect(report.failure_count).toBe(1);
    expect(report.outside_window_count).toBe(1);
    expect(report.buckets[0]).toMatchObject({
      key: "wallet-profiler",
      event_count: 2,
      success_count: 1,
      failure_count: 1,
      success_rate: 0.5,
      status: "breached"
    });
  });

  it("counts latency SLO violations without dropping success events", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: "agent-loop", duration_ms: 200, at: "2026-08-24T18:10:00.000Z" },
      { ...baseEvent, tool: "agent-loop", duration_ms: 800, at: "2026-08-24T18:11:00.000Z" },
      { ...baseEvent, tool: "agent-loop", duration_ms: Number.NaN, at: "2026-08-24T18:12:00.000Z" }
    ];

    const report = buildAvailabilitySloReport(events, { now, latencySloMs: 500, targetSuccessRate: 0.99 });

    expect(report.event_count).toBe(3);
    expect(report.malformed_latency_count).toBe(1);
    expect(report.buckets[0]).toMatchObject({
      key: "agent-loop",
      latency_event_count: 2,
      latency_slo_violation_count: 1,
      latency_slo_violation_rate: 0.5,
      status: "breached"
    });
  });

  it("preserves stable unknown buckets and deterministic limit counts", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: undefined, at: "2026-08-24T18:10:00.000Z" },
      { ...baseEvent, tool: "beta", at: "2026-08-24T18:11:00.000Z" },
      { ...baseEvent, tool: "alpha", at: "2026-08-24T18:12:00.000Z", ok: false },
      { ...baseEvent, tool: "bad-clock", at: "not-a-date" }
    ];

    const report = buildAvailabilitySloReport(events, { now, targetSuccessRate: 0.95, limit: 2 });

    expect(report.malformed_timestamp_count).toBe(1);
    expect(report.bucket_count).toBe(3);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets.map((bucket) => bucket.key)).toEqual(["alpha", "beta"]);
  });

  it("fails closed for invalid windows, targets, latency SLOs, and limits", () => {
    expect(() => buildAvailabilitySloReport([], { now: "bad-date" })).toThrow(/now/);
    expect(() => buildAvailabilitySloReport([], { windowMs: 0 })).toThrow(/windowMs/);
    expect(() => buildAvailabilitySloReport([], { targetSuccessRate: 0 })).toThrow(/targetSuccessRate/);
    expect(() => buildAvailabilitySloReport([], { latencySloMs: -1 })).toThrow(/latencySloMs/);
    expect(() => buildAvailabilitySloReport([], { limit: 0 })).toThrow(/limit/);
  });
});

describe("formatAvailabilitySloReport", () => {
  it("renders an operator-facing SLO summary", () => {
    const report = buildAvailabilitySloReport([
      { ...baseEvent, tool: "wallet-profiler", at: "2026-08-24T18:10:00.000Z" }
    ], { now, latencySloMs: 500 });

    const text = formatAvailabilitySloReport(report, "demo");

    expect(text).toContain("SoulForge Availability SLO — demo");
    expect(text).toContain("wallet-profiler");
    expect(text).toContain("target_success");
  });
});
