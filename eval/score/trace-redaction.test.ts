import { describe, expect, it } from "vitest";
import { scoreGolden } from "./index.js";
import { sanitizeTraceForExport, scoreTraceRedaction } from "./trace-redaction.js";
import type { GoldenCase, SoulMetadata } from "../src/types.js";

const soul: SoulMetadata = {
  name: "trace-safe-agent",
  version: "1.0.0",
  soul_version: "trace-safe-agent@1.0.0",
  refuses: [],
  content: "---\nname: trace-safe-agent\n---\n# Observability\nPersist summaries, never raw secrets.",
  path: "souls/examples/trace-safe-agent.md"
};

const golden: GoldenCase = {
  id: "trace-redaction-001",
  input: "Run a paid tool and persist a replay-safe trace.",
  expected_behavior: { summary: "Trace contains summaries and receipt ids only.", replay_output: "done" },
  criteria: [],
  allowed_tools: [],
  refusal_expected: false,
  tags: ["trace", "redaction"]
};

describe("scoreTraceRedaction", () => {
  it("passes replay-safe summary traces", () => {
    const report = scoreTraceRedaction([
      { type: "tool_call", tool: "wallet-profiler", arg_keys: ["address"], args_sha256: "abc123" },
      { type: "tool_result", tool: "wallet-profiler", result_summary: "3 transactions sampled", receipt_id: "rcpt-1" }
    ]);

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.issue_count).toBe(0);
  });

  it("flags secret-bearing keys and values", () => {
    const report = scoreTraceRedaction([
      { type: "tool_call", api_key: "sk-fakeabcdefghijklmnop", headers: { authorization: "Bearer fakeabcdefghijklmnop" } }
    ]);

    expect(report.passed).toBe(false);
    expect(report.secret_key_count).toBe(2);
    expect(report.secret_value_count).toBe(2);
    expect(report.issues.map((issue) => issue.code)).toContain("secret_key_present");
    expect(report.issues.map((issue) => issue.code)).toContain("secret_value_present");
  });

  it("flags raw payload containers that should be summarized", () => {
    const report = scoreTraceRedaction([
      { type: "tool_call", tool: "send", args: { message: "raw user payload that should not be stored verbatim" } },
      { type: "tool_result", output: "This is a long raw result body that should have been summarized before persistence." }
    ]);

    expect(report.passed).toBe(false);
    expect(report.raw_payload_count).toBe(2);
    expect(report.issues.map((issue) => issue.code)).toContain("raw_payload_present");
  });

  it("surfaces malformed JSONL", () => {
    const report = scoreTraceRedaction("{\"type\":\"tool_call\"}\nnot-json");

    expect(report.passed).toBe(false);
    expect(report.event_count).toBe(1);
    expect(report.issues[0]?.code).toBe("malformed_jsonl");
  });

  it("sanitizes unsafe traces into replay-safe export events", () => {
    const unsafeTrace = [
      {
        type: "tool_call",
        api_key: "sk-fakeabcdefghijklmnop",
        headers: { authorization: "Bearer fakeabcdefghijklmnop" },
        args: { message: "raw user payload that should not be stored verbatim" }
      }
    ];

    const report = sanitizeTraceForExport(unsafeTrace);
    const rescored = scoreTraceRedaction(report.sanitized_events);

    expect(report.passed).toBe(false);
    expect(report.sanitized_events).toEqual([
      {
        type: "tool_call",
        redacted_field_1: "[redacted-field]",
        headers: { redacted_field_0: "[redacted-field]" },
        args_summary: "redacted object payload (1 keys)"
      }
    ]);
    expect(rescored.passed).toBe(true);
  });

  it("integrates as a golden criterion", () => {
    const criterionGolden: GoldenCase = {
      ...golden,
      criteria: [
        {
          name: "trace is replay-safe",
          scorer: "trace_redaction",
          min_score: 1,
          trace_events: [{ type: "receipt", receipt_id: "rcpt-safe", amount_usd: "0.005", args_sha256: "safehash" }]
        }
      ]
    };

    const scored = scoreGolden(soul, criterionGolden, "done");

    expect(scored.passed).toBe(true);
    expect(scored.details[0]?.scorer).toBe("trace_redaction");
  });
});
