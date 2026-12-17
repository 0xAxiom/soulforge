import { describe, expect, it } from "vitest";
import { scoreProductionEvaluatorCoverage } from "./production-evaluator-coverage.js";

describe("scoreProductionEvaluatorCoverage", () => {
  it("passes when every turn has provenance-backed evaluator output", () => {
    const report = scoreProductionEvaluatorCoverage([
      {
        session_id: "s1",
        turn_id: "t1",
        evaluator_count: 2,
        facts_extracted: 1,
        signals_emitted: 1,
        facts: [{ key: "session.topic", source_evaluator: "topic", session_id: "s1", turn_id: "t1" }],
        signals: [{ name: "output_length", source_evaluator: "length" }],
        errors: [],
      },
    ]);

    expect(report.passed).toBe(true);
    expect(report.turn_count).toBe(1);
    expect(report.issues).toEqual([]);
  });

  it("fails closed on count mismatches, errors, and missing provenance", () => {
    const report = scoreProductionEvaluatorCoverage([
      {
        session_id: "s1",
        turn_id: "t1",
        evaluator_count: 1,
        facts_extracted: 2,
        signals_emitted: 1,
        facts: [{ key: "x", source_evaluator: "e", session_id: "other", turn_id: "t1" }],
        signals: [{ name: "x", source_evaluator: "e" }],
        errors: [{ name: "e", error: "boom" }],
      },
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "fact_count_mismatch",
      "fact_provenance_mismatch",
      "evaluator_error",
    ]));
  });

  it("accepts JSONL and detects duplicate turn ids", () => {
    const event = JSON.stringify({
      session_id: "s1", turn_id: "t1", evaluator_count: 0,
      facts_extracted: 0, signals_emitted: 0, facts: [], signals: [], errors: [],
    });
    const report = scoreProductionEvaluatorCoverage(`${event}\n${event}`);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("duplicate_turn");
  });
});
