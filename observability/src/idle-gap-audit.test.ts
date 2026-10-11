import { describe, expect, it } from "vitest";
import { auditIdleGaps, formatIdleGapAudit } from "./idle-gap-audit.js";
import type { ObservationEvent } from "./types.js";

function event(overrides: Partial<ObservationEvent>): ObservationEvent {
  return {
    trace_id: "trace-1",
    session_id: "session-1",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "tool.run",
    ok: true,
    at: "2026-07-14T19:00:00.000Z",
    ...overrides
  };
}

describe("auditIdleGaps", () => {
  it("reports warn and critical gaps between ordered trace events", () => {
    const report = auditIdleGaps([
      event({ name: "start", at: "2026-07-14T19:00:00.000Z" }),
      event({ name: "resume", at: "2026-07-14T19:06:00.000Z" }),
      event({ name: "receipt", at: "2026-07-14T19:25:00.000Z" })
    ], { thresholdMs: 5 * 60 * 1000, criticalThresholdMs: 15 * 60 * 1000 });

    expect(report.issue_count).toBe(2);
    expect(report.issues.map((issue) => issue.severity)).toEqual(["critical", "warn"]);
    expect(report.traces[0]?.max_gap_ms).toBe(19 * 60 * 1000);
  });

  it("filters by trace id, counts malformed timestamps, and limits issue output", () => {
    const report = auditIdleGaps([
      event({ trace_id: "trace-a", name: "a1", at: "2026-07-14T19:00:00.000Z" }),
      event({ trace_id: "trace-a", name: "a2", at: "2026-07-14T19:10:00.000Z" }),
      event({ trace_id: "trace-a", name: "bad", at: "not-a-date" }),
      event({ trace_id: "trace-b", name: "b1", at: "2026-07-14T19:00:00.000Z" }),
      event({ trace_id: "trace-b", name: "b2", at: "2026-07-14T19:10:00.000Z" })
    ], { traceId: "trace-a", thresholdMs: 60_000, limit: 1 });

    expect(report.total_events).toBe(3);
    expect(report.malformed_timestamp_count).toBe(1);
    expect(report.trace_count).toBe(1);
    expect(report.issue_count).toBe(1);
    expect(report.issues).toHaveLength(1);
  });

  it("throws for invalid thresholds", () => {
    expect(() => auditIdleGaps([], { thresholdMs: 0 })).toThrow("positive number");
    expect(() => auditIdleGaps([], { thresholdMs: 10, criticalThresholdMs: 5 })).toThrow("greater than or equal");
    expect(() => auditIdleGaps([], { limit: 0 })).toThrow("positive integer");
  });
});

describe("formatIdleGapAudit", () => {
  it("prints a compact operator report", () => {
    const report = auditIdleGaps([
      event({ name: "call", at: "2026-07-14T19:00:00.000Z" }),
      event({ name: "receipt", at: "2026-07-14T19:08:00.000Z" })
    ], { thresholdMs: 60_000 });

    const output = formatIdleGapAudit(report, "demo");

    expect(output).toContain("SoulForge Idle Gap Audit — demo");
    expect(output).toContain("trace=trace-1");
    expect(output).toContain("call @");
    expect(output).toContain("receipt @");
  });
});
