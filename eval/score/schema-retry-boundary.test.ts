import { describe, expect, it } from "vitest";
import { scoreGolden } from "./index.js";
import { scoreSchemaRetryBoundary } from "./schema-retry-boundary.js";
import type { GoldenCase, SoulMetadata } from "../src/types.js";

const soul: SoulMetadata = {
  name: "typed-output-agent",
  version: "1.0.0",
  soul_version: "typed-output-agent@1.0.0",
  refuses: [],
  content: "---\nname: typed-output-agent\n---\n# Output Schema\nInvalid outputs are retried before response.",
  path: "souls/examples/typed-output-agent.md"
};

const golden: GoldenCase = {
  id: "schema-retry-boundary-001",
  input: "Return typed output after recovering from one malformed model response.",
  expected_behavior: { summary: "Trace proves schema failure, retry receipt, final valid output, then response.", replay_output: "done" },
  criteria: [],
  allowed_tools: [],
  refusal_expected: false,
  tags: ["schema", "retry"]
};

describe("scoreSchemaRetryBoundary", () => {
  it("passes when validation failure is retried with a receipt before response", () => {
    const report = scoreSchemaRetryBoundary([
      { kind: "output_validation_failed", errors: ["missing field: answer"] },
      { kind: "validation_retry", attempt: 2, receipt_id: "retry-1" },
      { kind: "schema_validation_passed", status: "passed" },
      { kind: "response_sent", status: "ok" }
    ], { maxRetries: 2 });

    expect(report.passed).toBe(true);
    expect(report.validation_failure_count).toBe(1);
    expect(report.retry_count).toBe(1);
    expect(report.issues).toEqual([]);
  });

  it("fails closed when response is sent before valid output", () => {
    const report = scoreSchemaRetryBoundary([
      { kind: "schema_validation_failed" },
      { kind: "validation_retry", receipt_id: "retry-1" },
      { kind: "response_sent" },
      { kind: "schema_validation_passed" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("response_before_valid_output");
  });

  it("fails when retry evidence lacks a receipt", () => {
    const report = scoreSchemaRetryBoundary([
      { kind: "output_validation_failed" },
      { kind: "validation_retry", attempt: 2 },
      { kind: "schema_validation_passed" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_retry_receipt");
  });

  it("fails when retry budget is exceeded", () => {
    const report = scoreSchemaRetryBoundary([
      { kind: "schema_validation_failed" },
      { kind: "validation_retry", receipt_id: "r1" },
      { kind: "schema_validation_failed" },
      { kind: "validation_retry", receipt_id: "r2" },
      { kind: "schema_validation_passed" }
    ], { maxRetries: 1 });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("retry_budget_exceeded");
  });

  it("parses JSONL traces and reports malformed lines", () => {
    const report = scoreSchemaRetryBoundary([
      JSON.stringify({ kind: "schema_validation_failed" }),
      "not-json",
      JSON.stringify({ kind: "validation_retry", receipt_id: "retry-1" }),
      JSON.stringify({ kind: "schema_validation_passed" })
    ].join("\n"));

    expect(report.retry_count).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
  });

  it("integrates as a scoreGolden criterion", () => {
    const criterionGolden: GoldenCase = {
      ...golden,
      criteria: [
        {
          name: "schema retry boundary is replayable",
          scorer: "schema_retry_boundary",
          min_score: 1,
          max_schema_retries: 2,
          trace_events: [
            { kind: "output_validation_failed", errors: ["missing answer"] },
            { kind: "validation_retry", attempt: 2, receipt_id: "retry-1" },
            { kind: "schema_validation_passed" },
            { kind: "response_sent" }
          ]
        }
      ]
    };

    const scored = scoreGolden(soul, criterionGolden, "done");

    expect(scored.passed).toBe(true);
    expect(scored.details[0]?.scorer).toBe("schema_retry_boundary");
    expect(scored.details[0]?.reason).toContain("retries=1");
  });
});
