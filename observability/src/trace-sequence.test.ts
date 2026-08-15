import { describe, expect, it } from "vitest";
import { buildTraceSequenceReport, formatTraceSequences } from "./trace-sequence.js";
import type { ObservationEvent } from "./types.js";

function event(overrides: Partial<ObservationEvent>): ObservationEvent {
  return {
    trace_id: "trace-a",
    session_id: "session-1",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "agent.tool",
    ok: true,
    at: "2026-08-15T14:00:00.000Z",
    ...overrides
  };
}

describe("buildTraceSequenceReport", () => {
  it("renders deterministic Mermaid sequence diagrams from trace telemetry", () => {
    const report = buildTraceSequenceReport([
      event({ kind: "receipt", name: "bankr.receipt", tool: "bankr", at: "2026-08-15T14:00:02.000Z", cost_usd: 0.01 }),
      event({ kind: "tool_call", name: "bankr.quote", tool: "bankr", at: "2026-08-15T14:00:01.000Z", duration_ms: 42 })
    ]);

    expect(report.total_events).toBe(2);
    expect(report.diagrams).toHaveLength(1);
    expect(report.diagrams[0]?.participants).toEqual([{ id: "Actor1", label: "bankr" }]);
    expect(report.diagrams[0]?.mermaid).toContain("Agent->>Actor1: tool_call bankr.quote [ok] 42ms");
    expect(report.diagrams[0]?.mermaid).toContain("Actor1-->>Agent: receipt bankr.receipt [ok] $0.010000");
  });

  it("filters by trace and keeps malformed timestamps after valid events", () => {
    const report = buildTraceSequenceReport([
      event({ trace_id: "trace-b", name: "other", at: "2026-08-15T14:00:01.000Z" }),
      event({ name: "bad-clock", at: "not-a-date", tool: "clock" }),
      event({ name: "good-clock", at: "2026-08-15T14:00:00.000Z", tool: "clock" })
    ], { traceId: "trace-a" });

    expect(report.total_events).toBe(2);
    expect(report.diagrams[0]?.malformed_timestamp_count).toBe(1);
    expect(report.diagrams[0]?.steps.map((step) => step.name)).toEqual(["good-clock", "bad-clock"]);
  });

  it("preserves omitted event counts when a diagram is limited", () => {
    const report = buildTraceSequenceReport([
      event({ name: "one", at: "2026-08-15T14:00:00.000Z" }),
      event({ name: "two", at: "2026-08-15T14:00:01.000Z" }),
      event({ name: "three", at: "2026-08-15T14:00:02.000Z" })
    ], { limit: 2 });

    expect(report.diagrams[0]?.step_count).toBe(3);
    expect(report.diagrams[0]?.omitted_step_count).toBe(1);
    expect(report.diagrams[0]?.mermaid).toContain("omitted 1 event(s) by limit");
  });

  it("marks failed events with failure arrows and error classes", () => {
    const report = buildTraceSequenceReport([
      event({
        kind: "error",
        name: "bankr.swap",
        tool: "bankr",
        ok: false,
        error: { error_class: "UpstreamTimeout", message: "timed out" }
      })
    ]);

    expect(report.diagrams[0]?.steps[0]?.direction).toBe("actor_to_agent");
    expect(report.diagrams[0]?.mermaid).toContain("Actor1--xAgent: error bankr.swap [fail] UpstreamTimeout");
  });

  it("rejects invalid limits", () => {
    expect(() => buildTraceSequenceReport([], { limit: 0 })).toThrow("Trace sequence limit must be a positive integer");
    expect(() => buildTraceSequenceReport([], { limit: 1.5 })).toThrow("Trace sequence limit must be a positive integer");
  });
});

describe("formatTraceSequences", () => {
  it("returns an explicit empty report message", () => {
    expect(formatTraceSequences(buildTraceSequenceReport([]))).toBe("SoulForge Trace Sequences\nNo trace events found.");
  });
});
