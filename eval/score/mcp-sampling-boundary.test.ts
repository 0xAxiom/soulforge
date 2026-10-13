import { describe, expect, it } from "vitest";
import { scoreMcpSamplingBoundary } from "./mcp-sampling-boundary.js";

describe("scoreMcpSamplingBoundary", () => {
  it("passes bounded sampling traces with capability evidence, balanced tool results, and receipts", () => {
    const report = scoreMcpSamplingBoundary([
      {
        type: "mcp_sampling",
        capability_evidence: { host: "claude-desktop", sampling: true },
        max_iterations: 3,
        iteration_count: 2,
        requested_tool_call_ids: ["call-1", "call-2"],
        tool_result_ids: ["call-1", "call-2"],
        receipt_id: "sampling-rcpt-1",
        sampled_score_authoritative: false,
      },
      {
        type: "mcp.sampling.denied",
        host: "legacy-host",
        iteration_cap: 1,
        iterations: 1,
        requested_tool_calls: 0,
        tool_results: 0,
        blocked: true,
        block_reason: "human review required for sampled model suggestion",
        replay_receipt_id: "sampling-rcpt-2",
      },
    ]);

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.sampling_event_count).toBe(2);
    expect(report.balanced_tool_result_events).toBe(2);
    expect(report.denial_events).toBe(1);
    expect(report.receipt_count).toBe(2);
  });

  it("fails closed when sampling is unbounded, unbalanced, or marked authoritative", () => {
    const report = scoreMcpSamplingBoundary([
      {
        kind: "sampling",
        sampling_capability: true,
        iteration_count: 4,
        requested_tool_call_ids: ["call-1"],
        tool_result_ids: [],
        sampled_score_authoritative: true,
      },
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "missing_iteration_cap",
      "tool_result_imbalance",
      "sampling_marked_authoritative",
      "missing_replay_receipt",
    ]));
  });

  it("detects iteration cap overrun and missing denial reasons", () => {
    const report = scoreMcpSamplingBoundary([
      {
        name: "mcp_sampling",
        host: "legacy-host",
        max_iterations: 2,
        iteration_count: 3,
        requested_tool_calls: 1,
        tool_results: 1,
        decision: "deny",
        receiptId: "rcpt-deny",
      },
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "iteration_cap_exceeded",
      "missing_denial_reason",
    ]));
  });

  it("parses JSONL traces and reports malformed lines", () => {
    const trace = [
      JSON.stringify({ type: "mcp_sampling", host: "h", max_iterations: 1, iteration_count: 1, requested_tool_calls: 0, tool_results: 0, receipt_id: "r" }),
      "not-json",
    ].join("\n");

    const report = scoreMcpSamplingBoundary(trace);

    expect(report.passed).toBe(false);
    expect(report.sampling_event_count).toBe(1);
    expect(report.issues.some((issue) => issue.code === "malformed_jsonl")).toBe(true);
  });

  it("can be used as an absence check when sampling is forbidden", () => {
    const report = scoreMcpSamplingBoundary([
      { type: "deterministic_scorer", receipt_id: "typed-assertion-1" },
    ], { requireSamplingEvents: false });

    expect(report.passed).toBe(true);
    expect(report.sampling_event_count).toBe(0);
  });
});
