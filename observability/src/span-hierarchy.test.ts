import { describe, expect, it } from "vitest";
import type { ObservationEvent } from "./types.js";
import { auditSpanHierarchy, formatSpanHierarchy } from "./span-hierarchy.js";

const baseEvent: ObservationEvent = {
  trace_id: "trace-1",
  kind: "trace",
  name: "run",
  ok: true,
  at: "2026-08-20T14:00:00.000Z"
};

function event(overrides: Partial<ObservationEvent>): ObservationEvent {
  return { ...baseEvent, ...overrides };
}

describe("auditSpanHierarchy", () => {
  it("passes a trace → agent → generation → tool_call hierarchy", () => {
    const report = auditSpanHierarchy([
      event({ kind: "trace", name: "trace", span_id: "span-trace" }),
      event({ kind: "agent", name: "agent", span_id: "span-agent", parent_span_id: "span-trace" }),
      event({ kind: "generation", name: "model", span_id: "span-generation", parent_span_id: "span-agent" }),
      event({ kind: "tool_call", name: "tool", span_id: "span-tool", parent_span_id: "span-generation" })
    ], { requireRootTraceSpan: true });

    expect(report.ok).toBe(true);
    expect(report.issue_count).toBe(0);
    expect(report.span_events).toBe(4);
  });

  it("fails closed for missing span ids and orphan parents", () => {
    const report = auditSpanHierarchy([
      event({ kind: "agent", name: "agent-without-span" }),
      event({ kind: "tool_call", name: "tool", span_id: "span-tool", parent_span_id: "missing-parent" })
    ], { requireRootTraceSpan: true });

    expect(report.ok).toBe(false);
    expect(report.issues.map((entry) => entry.code)).toEqual([
      "missing_span_id",
      "missing_root_trace_span",
      "orphan_parent_span"
    ]);
  });

  it("detects parents that cross trace boundaries", () => {
    const report = auditSpanHierarchy([
      event({ trace_id: "trace-a", kind: "trace", name: "root-a", span_id: "root-a" }),
      event({ trace_id: "trace-b", kind: "agent", name: "agent-b", span_id: "agent-b", parent_span_id: "root-a" })
    ]);

    expect(report.ok).toBe(false);
    expect(report.issues[0]?.code).toBe("parent_trace_mismatch");
  });

  it("detects cyclic span ancestry", () => {
    const report = auditSpanHierarchy([
      event({ kind: "agent", name: "a", span_id: "a", parent_span_id: "b" }),
      event({ kind: "generation", name: "b", span_id: "b", parent_span_id: "a" })
    ]);

    expect(report.ok).toBe(false);
    expect(report.issues.some((entry) => entry.code === "span_cycle")).toBe(true);
  });

  it("formats operator-facing receipts", () => {
    const report = auditSpanHierarchy([event({ kind: "trace", name: "trace", span_id: "span-trace" })]);
    expect(formatSpanHierarchy(report, "demo")).toContain("SoulForge Span Hierarchy — demo");
  });
});
