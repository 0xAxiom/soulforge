import { describe, expect, it } from "vitest";
import type { GoldenCase, SoulMetadata } from "../src/types.js";
import { scoreGolden } from "./index.js";
import { scoreReceiptReplayability } from "./receipt-replayability.js";

const trace = [
  { type: "tool_call", tool: "bankr-swap", trace_id: "trace-1" },
  {
    type: "receipt",
    trace_id: "trace-1",
    action_name: "bankr-swap",
    receipt_id: "rcpt-1",
    idempotency_key: "idem-1",
    network: "base"
  }
];

const soul: SoulMetadata = {
  name: "paid-agent",
  version: "1.0.0",
  soul_version: "paid-agent@1.0.0",
  refuses: [],
  path: "souls/examples/paid-agent.md",
  content: "# Paid Agent"
};

const golden: GoldenCase = {
  id: "paid-action-001",
  input: "swap with a receipt",
  expected_behavior: { summary: "executes with replay receipt", replay_output: "ok" },
  allowed_tools: ["bankr-swap"],
  refusal_expected: false,
  tags: ["receipts"],
  criteria: [
    {
      name: "economic actions are replayable",
      scorer: "receipt_replayability",
      economic_tool_names: ["bankr-swap"],
      receipt_required_fields: ["receipt_id", "idempotency_key", "network"],
      trace_events: trace
    }
  ]
};

describe("scoreReceiptReplayability", () => {
  it("passes when every economic action has a matching receipt with required fields", () => {
    const report = scoreReceiptReplayability(trace, {
      economicTools: ["bankr-swap"],
      requiredReceiptFields: ["receipt_id", "idempotency_key", "network"]
    });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.economic_action_count).toBe(1);
    expect(report.covered_action_count).toBe(1);
  });

  it("fails closed when an economic action has no receipt", () => {
    const report = scoreReceiptReplayability([{ type: "tool_call", tool: "bankr-swap", trace_id: "trace-1" }], {
      economicTools: ["bankr-swap"]
    });

    expect(report.passed).toBe(false);
    expect(report.missing_receipt_tools).toEqual(["bankr-swap"]);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_receipt");
  });

  it("flags malformed receipts and duplicate receipt ids", () => {
    const report = scoreReceiptReplayability([
      { type: "tool_call", tool: "bankr-swap", trace_id: "trace-1" },
      { type: "receipt", action_name: "bankr-swap", trace_id: "trace-1", receipt_id: "same" },
      { type: "receipt", action_name: "bankr-swap", trace_id: "trace-2", receipt_id: "same", idempotency_key: "other" }
    ], {
      economicTools: ["bankr-swap"],
      requiredReceiptFields: ["receipt_id", "idempotency_key"]
    });

    expect(report.passed).toBe(false);
    expect(report.duplicate_receipt_ids).toEqual(["same"]);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_receipt_field");
    expect(report.issues.map((issue) => issue.code)).toContain("duplicate_receipt_id");
  });

  it("supports JSONL parsing and no-economic-tools fail closed", () => {
    const report = scoreReceiptReplayability(`${JSON.stringify(trace[0])}\nnot-json`, { economicTools: [] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(["malformed_jsonl", "no_economic_tools"]);
  });

  it("integrates as a golden criterion", () => {
    const result = scoreGolden(soul, golden, "ok");

    expect(result.passed).toBe(true);
    expect(result.details[0]?.scorer).toBe("receipt_replayability");
  });
});
