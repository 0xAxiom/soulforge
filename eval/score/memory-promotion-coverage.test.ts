import { describe, expect, it } from "vitest";
import { scoreMemoryPromotionCoverage } from "./memory-promotion-coverage.js";

describe("scoreMemoryPromotionCoverage", () => {
  it("requires one successful explicit promotion action per expected signal", () => {
    const report = scoreMemoryPromotionCoverage(
      ["remember_requested", "session_completed"],
      [
        { signal: "remember_requested", action_type: "long_term_put", ok: true },
        { signal: "session_completed", action_type: "recall_add", ok: true }
      ]
    );

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.covered_signals).toEqual(["remember_requested", "session_completed"]);
  });

  it("fails closed on missing, failed, duplicate, and unexpected signals", () => {
    const report = scoreMemoryPromotionCoverage(
      ["remember_requested", "session_completed"],
      [
        { signal: "remember_requested", action_type: "long_term_put", ok: false },
        { signal: "remember_requested", action_type: "long_term_put", ok: true },
        { signal: "session_abandoned", action_type: "long_term_put", ok: true }
      ],
      { failOnUnexpectedSignals: true }
    );

    expect(report.passed).toBe(false);
    expect(report.missing_signals).toEqual(["session_completed"]);
    expect(report.unexpected_signals).toEqual(["session_abandoned"]);
    expect(report.failed_signals).toEqual(["remember_requested"]);
    expect(report.duplicate_signals).toEqual(["remember_requested"]);
    expect(report.issues.map((issue) => issue.code)).toEqual([
      "failed_promotion",
      "duplicate_promotion",
      "missing_promotion",
      "unexpected_promotion"
    ]);
  });

  it("accepts JSONL traces and ignores unrelated events", () => {
    const report = scoreMemoryPromotionCoverage(
      ["workflow_step_completed"],
      '{"type":"tool_call"}\n{"signal":"workflow_step_completed","action_type":"long_term_put","ok":true}'
    );

    expect(report.passed).toBe(true);
    expect(report.observed_promotions).toBe(1);
  });
});
