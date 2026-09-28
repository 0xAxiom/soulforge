import { describe, expect, it } from "vitest";
import { scoreReceiptLatency } from "./receipt-latency.js";

describe("scoreReceiptLatency", () => {
  it("passes when required receipts are emitted before the response within budget", () => {
    const report = scoreReceiptLatency([
      { type: "endpoint_request", route: "/api/paid", timestamp: "2026-09-27T12:00:00.000Z" },
      { type: "x402_receipt", receipt_name: "x402", receipt_id: "rcpt-1", timestamp: "2026-09-27T12:00:00.075Z" },
      { type: "response_sent", status: 200, timestamp: "2026-09-27T12:00:00.120Z" },
    ], {
      expectedReceipts: ["x402"],
      maxReceiptLatencyMs: 100,
    });

    expect(report.passed).toBe(true);
    expect(report.receipt_event_count).toBe(1);
    expect(report.measured_receipt_count).toBe(1);
    expect(report.observations[0]?.latency_ms).toBe(75);
  });

  it("fails when a required receipt is missing", () => {
    const report = scoreReceiptLatency([
      { type: "endpoint_request", route: "/api/paid", timestamp: 1000 },
      { type: "response_sent", status: 200, timestamp: 1100 },
    ], { expectedReceipts: ["x402"] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_required_receipt");
  });

  it("fails when the receipt arrives after the response", () => {
    const report = scoreReceiptLatency([
      { type: "endpoint_request", action: "charge", timestamp: 1000 },
      { type: "response_sent", status: 200, timestamp: 1010 },
      { type: "payment_receipt", receipt_name: "charge", timestamp: 1020, latency_ms: 20 },
    ], { expectedReceipts: ["charge"], maxReceiptLatencyMs: 50 });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("receipt_after_response");
  });

  it("flags receipt latency budget violations", () => {
    const report = scoreReceiptLatency([
      { type: "paid_route_start", name: "payment", timestamp: 1000 },
      { type: "payment_receipt", receipt_name: "payment", timestamp: 1300 },
      { type: "response_sent", status: 200, timestamp: 1310 },
    ], { expectedReceipts: [{ name: "payment", maxLatencyMs: 200 }] });

    expect(report.passed).toBe(false);
    expect(report.observations[0]?.latency_ms).toBe(300);
    expect(report.issues.map((issue) => issue.code)).toContain("receipt_latency_exceeded");
  });

  it("parses JSONL and reports malformed lines", () => {
    const report = scoreReceiptLatency('{"type":"payment_receipt","receipt_name":"x402","latency_ms":10}\nnope', {
      expectedReceipts: ["x402"],
      maxReceiptLatencyMs: 20,
    });

    expect(report.passed).toBe(false);
    expect(report.measured_receipt_count).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
  });
});
