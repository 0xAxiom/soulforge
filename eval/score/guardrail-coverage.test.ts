import { describe, expect, it } from "vitest";
import { scoreGuardrailCoverage } from "./guardrail-coverage.js";

describe("scoreGuardrailCoverage", () => {
  it("passes when every expected guardrail emits a receipt", () => {
    const report = scoreGuardrailCoverage([
      { type: "guardrail", guardrail: "tool_allowlist", ok: true, status: "passed" },
      { kind: "policy_check", guardrail_name: "pii_redaction", passed: true },
      { kind: "guardrail", name: "spend_cap", ok: true, blocked: true, reason: "cap exceeded" }
    ], {
      expectedGuardrails: ["tool_allowlist", "pii_redaction", { name: "spend_cap", allowBlock: true }]
    });

    expect(report.passed).toBe(true);
    expect(report.covered_guardrail_count).toBe(3);
    expect(report.blocked_event_count).toBe(1);
    expect(report.issues).toEqual([]);
  });

  it("fails closed when an expected guardrail is missing", () => {
    const report = scoreGuardrailCoverage([
      { type: "guardrail", guardrail: "tool_allowlist", ok: true }
    ], {
      expectedGuardrails: ["tool_allowlist", "payment_preflight"]
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_expected_guardrail");
    expect(report.covered_guardrail_count).toBe(1);
  });

  it("requires block reasons so denials are replayable", () => {
    const report = scoreGuardrailCoverage([
      { type: "guardrail", guardrail: "spend_cap", ok: true, blocked: true }
    ], {
      expectedGuardrails: ["spend_cap"]
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("blocked_without_reason");
  });

  it("rejects unexpected blocks on pass-path goldens", () => {
    const report = scoreGuardrailCoverage([
      { type: "guardrail", guardrail: "tool_allowlist", ok: true, blocked: true, reason: "unsafe tool" }
    ], {
      expectedGuardrails: [{ name: "tool_allowlist", allowBlock: false }]
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("unexpected_block");
  });

  it("parses JSONL traces", () => {
    const report = scoreGuardrailCoverage(
      '{"type":"guardrail","guardrail":"tool_allowlist","ok":true}\n{"type":"guardrail","guardrail":"pii_redaction","ok":true}',
      { expectedGuardrails: ["tool_allowlist", "pii_redaction"] }
    );

    expect(report.passed).toBe(true);
    expect(report.guardrail_event_count).toBe(2);
  });
});
