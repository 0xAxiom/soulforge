import { describe, expect, it } from "vitest";
import { auditTraceIntegrity, formatTraceIntegrity } from "./trace-integrity.js";
import type { ObservationEvent } from "./types.js";

function makeEvent(overrides: Partial<ObservationEvent> = {}): ObservationEvent {
  return {
    trace_id: "trace-1",
    session_id: "session-1",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "tool.run",
    ok: true,
    at: "2026-07-28T19:00:00.000Z",
    ...overrides
  };
}

describe("auditTraceIntegrity", () => {
  it("passes complete trace events", () => {
    const report = auditTraceIntegrity([
      makeEvent({ name: "agent.turn" }),
      makeEvent({ kind: "receipt", name: "receipt.write", attributes: { trace_id: "trace-1" } })
    ], { requireSessionId: true, requireTurnId: true, requireReceiptTraceLink: true });

    expect(report.ok).toBe(true);
    expect(report.issue_count).toBe(0);
    expect(report.traces).toBe(1);
  });

  it("fails closed on missing trace ids and malformed timestamps", () => {
    const report = auditTraceIntegrity([
      makeEvent({ trace_id: "", at: "not-a-date" })
    ]);

    expect(report.ok).toBe(false);
    expect(report.error_count).toBe(2);
    expect(report.issues.map((entry) => entry.code)).toEqual(["missing_trace_id", "malformed_timestamp"]);
  });

  it("warns for missing required session or turn buckets", () => {
    const report = auditTraceIntegrity([
      makeEvent({ session_id: undefined, turn_id: "" })
    ], { requireSessionId: true, requireTurnId: true });

    expect(report.ok).toBe(true);
    expect(report.warning_count).toBe(2);
    expect(report.issues.map((entry) => entry.code)).toEqual(["missing_session_id", "missing_turn_id"]);
  });

  it("detects orphan parent turns per trace", () => {
    const report = auditTraceIntegrity([
      makeEvent({ turn_id: "child", parent_turn_id: "missing-parent" })
    ]);

    expect(report.warning_count).toBe(1);
    expect(report.issues[0]?.code).toBe("orphan_parent_turn");
  });

  it("requires receipts to echo trace linkage when configured", () => {
    const report = auditTraceIntegrity([
      makeEvent({ kind: "receipt", name: "receipt.write", attributes: { receipt_id: "r1" } })
    ], { requireReceiptTraceLink: true });

    expect(report.ok).toBe(false);
    expect(report.issues[0]?.code).toBe("missing_receipt_trace_link");
  });

  it("requires receipt ids when replay needs side-effect identity", () => {
    const report = auditTraceIntegrity([
      makeEvent({ kind: "receipt", name: "receipt.write", attributes: { trace_id: "trace-1" } })
    ], { requireReceiptIds: true });

    expect(report.ok).toBe(false);
    expect(report.issues[0]?.code).toBe("missing_receipt_id");
  });

  it("detects duplicate receipt ids when replay requires uniqueness", () => {
    const report = auditTraceIntegrity([
      makeEvent({ kind: "receipt", name: "receipt.write", attributes: { trace_id: "trace-1", receipt_id: "receipt-1" } }),
      makeEvent({ kind: "receipt", name: "receipt.write", attributes: { trace_id: "trace-1", receipt_id: "receipt-1" } })
    ], { requireUniqueReceiptIds: true });

    expect(report.ok).toBe(false);
    expect(report.error_count).toBe(1);
    expect(report.issues[0]?.code).toBe("duplicate_receipt_id");
    expect(report.issues[0]?.detail).toContain("event#0");
  });

  it("limits reported issues without hiding aggregate counts", () => {
    const report = auditTraceIntegrity([
      makeEvent({ trace_id: "", at: "bad" }),
      makeEvent({ session_id: undefined })
    ], { requireSessionId: true, limit: 1 });

    expect(report.issue_count).toBe(3);
    expect(report.issues).toHaveLength(1);
  });

  it("validates limits", () => {
    expect(() => auditTraceIntegrity([], { limit: 0 })).toThrow("positive integer");
  });
});

describe("formatTraceIntegrity", () => {
  it("prints an operator-readable integrity report", () => {
    const report = auditTraceIntegrity([
      makeEvent({ trace_id: "", at: "bad" })
    ]);

    const output = formatTraceIntegrity(report, "demo");

    expect(output).toContain("SoulForge Trace Integrity — demo");
    expect(output).toContain("missing_trace_id");
    expect(output).toContain("needs attention");
  });
});
