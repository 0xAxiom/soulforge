import { describe, expect, it } from "vitest";
import { scoreRecallRankingCoverage } from "./recall-ranking-coverage.js";

const completeResults = [
  {
    id: "decision-1",
    namespace: "decisions",
    text: "Use SQLite recall with composite ranking.",
    score: 0.83,
    importance: 0.8,
    score_components: {
      semantic: 0.9,
      recency: 0.7,
      importance: 0.8,
    },
    score_weights: {
      semantic: 0.6,
      recency: 0.3,
      importance: 0.1,
    },
    provenance: {
      schema_version: "memory-record.v1",
      embedding_version: "local-hash-v1",
      created_at: "2026-10-09T12:00:00.000Z",
    },
  },
];

describe("scoreRecallRankingCoverage", () => {
  it("passes recall results with normalized composite ranking evidence", () => {
    const report = scoreRecallRankingCoverage(completeResults, {
      expectedMemoryIds: ["decision-1"],
      minResults: 1,
      minScore: 0.5,
    });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.issues).toEqual([]);
    expect(report.coveredMemoryIds).toEqual(["decision-1"]);
  });

  it("fails closed on missing components, unnormalized weights, stale math, and missing ids", () => {
    const report = scoreRecallRankingCoverage([
      {
        id: "partial",
        namespace: "decisions",
        text: "Thin result",
        score: 0.9,
        importance: 0.5,
        score_components: { semantic: 0.2, recency: 0.2 },
        score_weights: { semantic: 0.8, recency: 0.8, importance: 0.2 },
        provenance: { schema_version: "memory-record.v1" },
      },
    ], {
      expectedMemoryIds: ["decision-1"],
      minScore: 0.95,
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "below_min_score",
      "missing_score_component",
      "weights_not_normalized",
      "score_mismatch",
      "missing_provenance",
      "missing_expected_memory",
    ]));
    expect(report.missingMemoryIds).toEqual(["decision-1"]);
  });

  it("returns missing_results for non-array inputs", () => {
    const report = scoreRecallRankingCoverage(null, { expectedMemoryIds: ["decision-1"] });

    expect(report.passed).toBe(false);
    expect(report.score).toBe(0);
    expect(report.issues[0]?.code).toBe("missing_results");
    expect(report.missingMemoryIds).toEqual(["decision-1"]);
  });
});
