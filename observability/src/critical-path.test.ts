import { describe, expect, it } from "vitest";
import { buildCriticalPathReport, formatCriticalPathReport } from "./critical-path.js";
import type { ObservationEvent } from "./types.js";

function event(overrides: Partial<ObservationEvent>): ObservationEvent {
  return {
    trace_id: "trace-a",
    session_id: "session-1",
    turn_id: "turn-1",
    kind: "agent",
    name: "agent.root",
    ok: true,
    at: "2026-08-31T14:00:00.000Z",
    duration_ms: 100,
    span_id: "root",
    ...overrides
  };
}

describe("buildCriticalPathReport", () => {
  it("finds the slowest nested timed span path per trace", () => {
    const report = buildCriticalPathReport([
      event({ name: "agent.root", duration_ms: 100, span_id: "root" }),
      event({ kind: "tool_call", name: "bankr.quote", tool: "bankr", duration_ms: 300, span_id: "tool-a", parent_span_id: "root", at: "2026-08-31T14:00:01.000Z" }),
      event({ kind: "generation", name: "model.reason", duration_ms: 20, span_id: "model-a", parent_span_id: "root", at: "2026-08-31T14:00:02.000Z" }),
      event({ kind: "guardrail", name: "cap.check", duration_ms: 40, span_id: "guard-a", parent_span_id: "tool-a", at: "2026-08-31T14:00:03.000Z" })
    ]);

    expect(report.trace_count).toBe(1);
    expect(report.considered_span_count).toBe(4);
    expect(report.traces[0]?.critical_path_ms).toBe(440);
    expect(report.traces[0]?.path.map((span) => span.name)).toEqual(["agent.root", "bankr.quote", "cap.check"]);
  });

  it("counts malformed and orphan spans without hiding the usable path", () => {
    const report = buildCriticalPathReport([
      event({ name: "root", duration_ms: 25, span_id: "root" }),
      event({ name: "orphan", duration_ms: 80, span_id: "lost", parent_span_id: "missing" }),
      event({ name: "missing-duration", duration_ms: undefined, span_id: "bad" }),
      event({ name: "missing-span", duration_ms: 12, span_id: undefined })
    ]);

    expect(report.malformed_span_count).toBe(2);
    expect(report.orphan_span_count).toBe(1);
    expect(report.traces[0]?.critical_path_ms).toBe(80);
    expect(report.traces[0]?.path.map((span) => span.name)).toEqual(["orphan"]);
  });

  it("filters traces and rejects invalid limits", () => {
    const report = buildCriticalPathReport([
      event({ trace_id: "trace-a", duration_ms: 10, span_id: "a" }),
      event({ trace_id: "trace-b", duration_ms: 999, span_id: "b" })
    ], { traceId: "trace-a" });

    expect(report.trace_count).toBe(1);
    expect(report.traces[0]?.trace_id).toBe("trace-a");
    expect(() => buildCriticalPathReport([], { limit: 0 })).toThrow("Critical path limit must be a positive integer");
  });
});

describe("formatCriticalPathReport", () => {
  it("prints a compact operator report", () => {
    const formatted = formatCriticalPathReport(buildCriticalPathReport([
      event({ duration_ms: 25, span_id: "root" })
    ]), "demo");

    expect(formatted).toContain("SoulForge Critical Path — demo");
    expect(formatted).toContain("trace-a: 25ms path=agent:agent.root(25ms)");
  });

  it("prints an explicit empty state", () => {
    expect(formatCriticalPathReport(buildCriticalPathReport([]))).toContain("No timed spans found.");
  });
});
