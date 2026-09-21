import { describe, expect, it } from "vitest";
import { scoreGolden, scoreTraceIntegrity } from "./index.js";
import type { GoldenCase, SoulMetadata } from "../src/types.js";

describe("scoreTraceIntegrity", () => {
  it("passes a correlated trace with span hierarchy and unique receipts", () => {
    const report = scoreTraceIntegrity([
      { trace_id: "tr-1", session_id: "s-1", turn_id: "t-1", span_id: "root", created_at: "2026-01-01T00:00:00.000Z", duration_ms: 4 },
      { trace_id: "tr-1", session_id: "s-1", turn_id: "t-1", span_id: "tool", parent_span_id: "root", receipt_id: "rcpt-1", created_at: "2026-01-01T00:00:01.000Z", duration_ms: 12 }
    ]);

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.span_count).toBe(2);
    expect(report.receipt_count).toBe(1);
  });

  it("flags replay-breaking identifier and hierarchy gaps", () => {
    const report = scoreTraceIntegrity([
      { trace_id: "tr-1", session_id: "s-1", turn_id: "t-1", span_id: "root", receipt_id: "r", created_at: "2026-01-01T00:00:02.000Z", duration_ms: 1 },
      { trace_id: "tr-2", session_id: "s-1", turn_id: "t-1", span_id: "root", parent_span_id: "missing", receipt_id: "r", created_at: "2026-01-01T00:00:01.000Z", duration_ms: -1 },
      { trace_id: "tr-1", session_id: "s-1" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "mixed_trace_id",
      "duplicate_span_id",
      "orphan_parent_span",
      "duplicate_receipt_id",
      "negative_duration_ms",
      "timestamp_regression",
      "missing_turn_id"
    ]));
  });

  it("parses JSONL and reports malformed lines", () => {
    const report = scoreTraceIntegrity('{"trace_id":"tr","session_id":"s","turn_id":"t"}\nnot json');
    expect(report.passed).toBe(false);
    expect(report.issues.some((issue) => issue.code === "malformed_jsonl")).toBe(true);
  });

  it("integrates with golden scoring", () => {
    const soul: SoulMetadata = {
      name: "trace-agent",
      version: "0.1.0",
      soul_version: "trace-agent@0.1.0",
      refuses: [],
      content: "# Trace Agent",
      path: "souls/examples/trace-agent.md"
    };
    const golden: GoldenCase = {
      id: "trace-integrity-001",
      input: "run",
      expected_behavior: { summary: "emits replayable telemetry", replay_output: "done" },
      allowed_tools: [],
      refusal_expected: false,
      tags: ["trace"],
      criteria: [{
        name: "trace has replay ids",
        scorer: "trace_integrity",
        min_score: 1,
        trace_events: [{ trace_id: "tr", session_id: "s", turn_id: "t", span_id: "root" }]
      }]
    };

    const result = scoreGolden(soul, golden, "done");
    expect(result.passed).toBe(true);
    expect(result.details[0]?.reason).toContain("trace_integrity");
  });
});
