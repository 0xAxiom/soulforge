import { describe, expect, it } from "vitest";
import type { RecallResult } from "./recall.js";
import { diagnoseRecallResults } from "./recall-diagnostics.js";

const BASE_RESULT: Omit<RecallResult, "id" | "score" | "score_components"> = {
  namespace: "default",
  text: "memory text",
  metadata: {},
  importance: 0.5,
  score_weights: { semantic: 0.6, recency: 0.3, importance: 0.1 },
  provenance: {
    schema_version: "memory-record.v1",
    embedding_version: "local-hash-v1",
    reflection_version: null,
    source_transcript_hash: null,
    soul_version: null,
    model_provider: null,
    model_name: null,
    generated_at: "2026-06-01T00:00:00.000Z",
    reflection_strategy_version: null
  }
};

describe("diagnoseRecallResults", () => {
  it("returns a passing contribution breakdown for a strong semantic winner", () => {
    const report = diagnoseRecallResults(
      [
        result("winner", 0.85, { semantic: 0.9, recency: 0.9, importance: 0.4 }),
        result("second", 0.42, { semantic: 0.35, recency: 0.7, importance: 0.2 })
      ],
      { query: "x402 pricing", nearTieThreshold: 0.05 }
    );

    expect(report.passed).toBe(true);
    expect(report.query).toBe("x402 pricing");
    expect(report.top_result_id).toBe("winner");
    expect(report.top_score_gap).toBe(0.43);
    expect(report.diagnostics[0]?.dominant_component).toBe("semantic");
    expect(report.diagnostics[0]?.contributions.semantic).toBe(0.54);
    expect(report.issues).toEqual([]);
  });

  it("warns when recall returns no results", () => {
    const report = diagnoseRecallResults([]);

    expect(report.passed).toBe(false);
    expect(report.issues[0]?.code).toBe("no_results");
    expect(report.recommendations[0]).toContain("Write a reflection");
  });

  it("flags near ties so callers can avoid pretending ranking is certain", () => {
    const report = diagnoseRecallResults([
      result("a", 0.61, { semantic: 0.6, recency: 0.8, importance: 0.1 }),
      result("b", 0.59, { semantic: 0.58, recency: 0.8, importance: 0.1 })
    ]);

    expect(report.passed).toBe(true);
    expect(report.top_score_gap).toBe(0.02);
    expect(report.issues.some((issue) => issue.code === "near_tie")).toBe(true);
    expect(report.recommendations).toContain("Show multiple memories to the agent or ask the caller to disambiguate before acting.");
  });

  it("warns when recency or importance beats weak semantic similarity", () => {
    const report = diagnoseRecallResults([
      {
        ...result("fresh-but-unrelated", 0.31, { semantic: 0.05, recency: 1, importance: 0.05 }),
        score_weights: { semantic: 0.2, recency: 0.75, importance: 0.05 }
      },
      {
        ...result("important-but-unrelated", 0.3, { semantic: 0.04, recency: 0.2, importance: 1 }),
        score_weights: { semantic: 0.1, recency: 0.1, importance: 0.8 }
      }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("weak_semantic_match");
    expect(report.issues.map((issue) => issue.code)).toContain("recency_dominates");
    expect(report.issues.map((issue) => issue.code)).toContain("importance_dominates");
  });
});

function result(id: string, score: number, score_components: RecallResult["score_components"]): RecallResult {
  return {
    ...BASE_RESULT,
    id,
    score,
    score_components
  };
}
