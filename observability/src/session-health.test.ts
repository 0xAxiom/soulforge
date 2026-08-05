import { describe, expect, it } from "vitest";
import { buildSessionHealthReport, formatSessionHealth } from "./session-health.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-a",
  kind: "tool_call" as const,
  name: "agent.turn",
  ok: true,
  at: "2026-08-05T14:00:00.000Z"
};

describe("buildSessionHealthReport", () => {
  it("groups failures, cost, and latency by session", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, session_id: "session-ok", duration_ms: 80, cost_usd: 0.001 },
      { ...baseEvent, session_id: "session-bad", at: "2026-08-05T14:01:00.000Z", duration_ms: 2_000, cost_usd: 0.02 },
      { ...baseEvent, session_id: "session-bad", at: "2026-08-05T14:02:00.000Z", kind: "error", ok: false, duration_ms: 2_500, cost_usd: 0.03 }
    ];

    const report = buildSessionHealthReport(events, { latencySloMs: 1_000, budgetUsd: 0.025 });
    const bad = report.buckets.find((bucket) => bucket.session_id === "session-bad");

    expect(report.session_count).toBe(2);
    expect(report.total_failures).toBe(1);
    expect(report.total_cost_usd).toBe(0.051);
    expect(bad?.failures).toBe(1);
    expect(bad?.latency_slo_violations).toBe(2);
    expect(bad?.p95_latency_ms).toBe(2500);
    expect(bad?.status).toBe("critical");
  });

  it("uses a stable unknown-session bucket for missing session ids", () => {
    const report = buildSessionHealthReport([
      { ...baseEvent, duration_ms: 100 },
      { ...baseEvent, session_id: "   ", duration_ms: 120 }
    ]);

    expect(report.buckets).toHaveLength(1);
    expect(report.buckets[0]?.session_id).toBe("unknown-session");
    expect(report.buckets[0]?.event_count).toBe(2);
  });

  it("sorts critical and degraded sessions ahead of healthy sessions", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, session_id: "healthy", duration_ms: 90 },
      { ...baseEvent, session_id: "critical", kind: "error", ok: false, duration_ms: 5_000 },
      { ...baseEvent, session_id: "degraded", duration_ms: 2_000 }
    ];

    const report = buildSessionHealthReport(events, { latencySloMs: 1_000 });
    expect(report.buckets.map((bucket) => bucket.session_id)).toEqual(["critical", "degraded", "healthy"]);
  });

  it("preserves omitted session counts when output is limited", () => {
    const report = buildSessionHealthReport([
      { ...baseEvent, session_id: "one" },
      { ...baseEvent, session_id: "two" },
      { ...baseEvent, session_id: "three" }
    ], { limit: 2 });

    expect(report.buckets).toHaveLength(2);
    expect(report.omitted_session_count).toBe(1);
  });

  it("fails closed for invalid options", () => {
    expect(() => buildSessionHealthReport([], { latencySloMs: 0 })).toThrow(/latencySloMs/);
    expect(() => buildSessionHealthReport([], { budgetUsd: -1 })).toThrow(/budgetUsd/);
    expect(() => buildSessionHealthReport([], { limit: 0 })).toThrow(/limit/);
  });
});

describe("formatSessionHealth", () => {
  it("renders an operator-facing health summary", () => {
    const report = buildSessionHealthReport([
      { ...baseEvent, session_id: "session-a", duration_ms: 1_500, cost_usd: 0.004 }
    ]);

    expect(formatSessionHealth(report, "demo")).toContain("SoulForge Session Health — demo");
    expect(formatSessionHealth(report, "demo")).toContain("session-a");
  });
});
