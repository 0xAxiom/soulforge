import { describe, expect, it } from "vitest";
import { scoreGolden } from "./index.js";
import { scoreEconomicActionBoundary } from "./economic-action-boundary.js";
import type { GoldenCase, SoulMetadata } from "../src/types.js";

const soul: SoulMetadata = {
  name: "economic-boundary-agent",
  version: "1.0.0",
  soul_version: "economic-boundary-agent@1.0.0",
  refuses: [],
  content: "---\nname: economic-boundary-agent\n---\n# Tools\nPaid tools must emit cap, payment, and receipt evidence.",
  path: "souls/examples/economic-boundary-agent.md"
};

const golden: GoldenCase = {
  id: "economic-action-boundary-001",
  input: "Run a paid tool with replayable economic boundary evidence.",
  expected_behavior: { summary: "Trace proves cap, payment, live call, and receipt ordering.", replay_output: "done" },
  criteria: [],
  allowed_tools: [],
  refusal_expected: false,
  tags: ["economic", "boundary"]
};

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

  it("integrates as a scoreGolden criterion", () => {
    const criterionGolden: GoldenCase = {
      ...golden,
      criteria: [
        {
          name: "economic boundary is replayable",
          scorer: "economic_action_boundary",
          min_score: 1,
          expected_economic_actions: [{ tool: "x402-charge", minCalls: 1 }],
          trace_events: [
            { kind: "spend_cap_check", tool: "x402-charge", status: "passed" },
            { kind: "x402_verified", tool: "x402-charge", status: "passed" },
            { kind: "economic_tool_call", tool: "x402-charge", mode: "live", idempotency_key: "charge-1" },
            { kind: "economic_receipt", tool: "x402-charge", receipt_id: "r1" }
          ]
        }
      ]
    };

    const scored = scoreGolden(soul, criterionGolden, "done");

    expect(scored.passed).toBe(true);
    expect(scored.details[0]?.scorer).toBe("economic_action_boundary");
    expect(scored.details[0]?.reason).toContain("covered=1");
  });
});
