import { describe, expect, it } from "vitest";
import { auditReceiptLatency, formatReceiptLatency } from "./receipt-latency.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-receipt-latency",
  session_id: "session-receipts",
  ok: true,
  at: "2026-09-11T14:00:00.000Z"
};

describe("auditReceiptLatency", () => {
  it("passes economic actions whose receipts arrive within budget", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, kind: "tool_call", name: "x402.charge", tool: "x402-charge", usdc_amount: "0.01", attributes: { receipt_id: "r-1" } },
      { ...baseEvent, kind: "receipt", name: "x402.receipt", at: "2026-09-11T14:00:00.350Z", attributes: { receipt_id: "r-1" } }
    ];

    const report = auditReceiptLatency(events, { budgetMs: 500 });

    expect(report.action_count).toBe(1);
    expect(report.within_budget_count).toBe(1);
    expect(report.buckets[0]?.latency_ms).toBe(350);
  });

  it("reports late receipts and missing receipts before operators trust economic replay", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, kind: "tool_call", name: "bankr.swap", tool: "bankr", attributes: { economic: true, idempotency_key: "idem-1" } },
      { ...baseEvent, kind: "receipt", name: "bankr.receipt", at: "2026-09-11T14:00:02.000Z", attributes: { idempotency_key: "idem-1" } },
      { ...baseEvent, kind: "tool_call", name: "bankr.swap", tool: "bankr", at: "2026-09-11T14:01:00.000Z", attributes: { economic: true, idempotency_key: "idem-2" } }
    ];

    const report = auditReceiptLatency(events, { budgetMs: 1000 });
    const statuses = report.buckets.map((bucket) => bucket.status);

    expect(report.late_count).toBe(1);
    expect(report.missing_count).toBe(1);
    expect(statuses).toEqual(["missing", "late"]);
  });

  it("can audit an explicit economic tool allowlist even without payment attributes", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, kind: "tool_call", name: "registry.register", tool: "registry-register", attributes: { action_id: "register-1" } },
      { ...baseEvent, kind: "receipt", name: "registry.receipt", at: "2026-09-11T14:00:00.100Z" }
    ];

    const report = auditReceiptLatency(events, { economicToolNames: ["registry-register"] });

    expect(report.action_count).toBe(1);
    expect(report.within_budget_count).toBe(1);
  });

  it("fails closed for invalid budgets and limits", () => {
    expect(() => auditReceiptLatency([], { budgetMs: -1 })).toThrow(/non-negative/);
    expect(() => auditReceiptLatency([], { limit: 0 })).toThrow(/positive/);
  });
});

describe("formatReceiptLatency", () => {
  it("renders a compact receipt latency report", () => {
    const report = auditReceiptLatency([
      { ...baseEvent, kind: "tool_call", name: "x402.charge", tool: "x402-charge", usdc_amount: "0.01", attributes: { receipt_id: "r-1" } }
    ]);

    const text = formatReceiptLatency(report, "demo");

    expect(text).toContain("SoulForge Receipt Latency — demo");
    expect(text).toContain("x402-charge");
    expect(text).toContain("missing");
  });
});
