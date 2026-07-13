import { describe, expect, it } from "vitest";
import { auditReceiptCompleteness, formatReceiptCompleteness } from "./receipt-completeness.js";
import type { ObservationEvent } from "./types.js";

function event(partial: Partial<ObservationEvent> & Pick<ObservationEvent, "kind" | "name" | "trace_id">): ObservationEvent {
  return {
    ok: true,
    at: "2026-07-12T00:00:00.000Z",
    ...partial,
  };
}

describe("auditReceiptCompleteness", () => {
  it("passes when economic actions have matching receipts with required attributes", () => {
    const report = auditReceiptCompleteness([
      event({ trace_id: "t1", kind: "cost", name: "x402.payment", cost_usd: 0.01 }),
      event({
        trace_id: "t1",
        kind: "receipt",
        name: "x402.payment",
        attributes: {
          receipt_id: "rcpt-1",
          idempotency_key: "idem-1",
          network: "base",
        },
      }),
    ]);

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.economic_action_count).toBe(1);
    expect(report.covered_action_count).toBe(1);
    expect(report.issues).toEqual([]);
  });

  it("fails closed when a cost event has no receipt", () => {
    const report = auditReceiptCompleteness([
      event({ trace_id: "t1", kind: "cost", name: "bankr.swap", cost_usd: 0.05 }),
    ]);

    expect(report.passed).toBe(false);
    expect(report.missing_receipt_count).toBe(1);
    expect(report.issues[0]?.code).toBe("missing_receipt");
  });

  it("accepts action_name on receipt attributes for differently named receipt events", () => {
    const report = auditReceiptCompleteness([
      event({ trace_id: "t1", kind: "tool_call", name: "swap.execute", tool: "bankr", usdc_amount: "12.50" }),
      event({
        trace_id: "t1",
        kind: "receipt",
        name: "bankr.receipt",
        attributes: {
          action_name: "swap.execute",
          receipt_id: "rcpt-2",
          idempotency_key: "idem-2",
          network: "base",
        },
      }),
    ]);

    expect(report.passed).toBe(true);
    expect(report.covered_action_count).toBe(1);
  });

  it("reports malformed receipt attributes without hiding action coverage", () => {
    const report = auditReceiptCompleteness([
      event({ trace_id: "t1", kind: "cost", name: "x402.payment", cost_usd: 0.01 }),
      event({
        trace_id: "t1",
        kind: "receipt",
        name: "x402.payment",
        attributes: {
          receipt_id: "",
          idempotency_key: "idem-1",
        },
      }),
    ], { minScore: 1 });

    expect(report.covered_action_count).toBe(1);
    expect(report.malformed_receipt_count).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(["malformed_attribute", "missing_attribute"]);
  });

  it("can treat configured tool calls as economic actions even without usdc_amount", () => {
    const report = auditReceiptCompleteness([
      event({ trace_id: "t1", kind: "tool_call", name: "registerTool", tool: "tool-registry" }),
    ], { economicTools: ["tool-registry"] });

    expect(report.passed).toBe(false);
    expect(report.issues[0]?.code).toBe("missing_receipt");
  });

  it("formats operator-readable output", () => {
    const report = auditReceiptCompleteness([
      event({ trace_id: "t1", kind: "cost", name: "x402.payment", cost_usd: 0.01 }),
    ]);

    expect(formatReceiptCompleteness(report, "demo")).toContain("Receipt completeness — demo");
    expect(formatReceiptCompleteness(report, "demo")).toContain("missing_receipt");
  });

  it("throws on invalid minScore", () => {
    expect(() => auditReceiptCompleteness([], { minScore: 2 })).toThrow(RangeError);
  });
});
