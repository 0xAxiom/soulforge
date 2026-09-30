import { describe, expect, it } from "vitest";
import { scoreEconomicActionBoundary } from "./economic-action-boundary.js";

describe("scoreEconomicActionBoundary", () => {
  it("passes when cap, payment, live call, and receipt appear in order", () => {
    const report = scoreEconomicActionBoundary([
      { kind: "cap_check", tool: "bankr-trade", status: "passed" },
      { kind: "x402_verified", tool: "bankr-trade", status: "passed" },
      { kind: "economic_tool_call", tool: "bankr-trade", mode: "live", idempotency_key: "trade-1" },
      { kind: "economic_receipt", tool: "bankr-trade", receipt_id: "rcpt-1" }
    ], { expectedActions: ["bankr-trade"] });

    expect(report.passed).toBe(true);
    expect(report.covered_action_count).toBe(1);
    expect(report.observations[0]?.idempotency_key).toBe("trade-1");
    expect(report.issues).toEqual([]);
  });

  it("fails closed when a side effect happens before payment", () => {
    const report = scoreEconomicActionBoundary([
      { kind: "cap_check", tool: "send-usdc", status: "passed" },
      { kind: "tool_call", tool: "send-usdc", live: true },
      { kind: "economic_receipt", tool: "send-usdc", receipt_id: "rcpt-2" }
    ], { expectedActions: ["send-usdc"] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_payment_authorization");
    expect(report.issues.map((issue) => issue.code)).toContain("side_effect_before_payment");
  });

  it("fails when an expected economic action never appears", () => {
    const report = scoreEconomicActionBoundary([
      { kind: "cap_check", tool: "bankr-trade", status: "passed" }
    ], { expectedActions: ["bankr-trade"] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_expected_action");
  });

  it("parses JSONL traces and reports malformed lines", () => {
    const report = scoreEconomicActionBoundary([
      JSON.stringify({ kind: "cap_check", tool: "x402-charge", status: "passed" }),
      "not-json",
      JSON.stringify({ kind: "x402_verified", tool: "x402-charge", status: "passed" }),
      JSON.stringify({ kind: "economic_action", tool: "x402-charge", mode: "live" }),
      JSON.stringify({ kind: "receipt", tool: "x402-charge", receipt_id: "r1" })
    ].join("\n"), { expectedActions: ["x402-charge"] });

    expect(report.economic_action_count).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
  });
});
