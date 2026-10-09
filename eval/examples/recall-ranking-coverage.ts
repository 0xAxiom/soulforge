import { scoreRecallRankingCoverage } from "../score/recall-ranking-coverage.js";

const results = [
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

const report = scoreRecallRankingCoverage(results, {
  expectedMemoryIds: ["decision-1"],
  minResults: 1,
  minScore: 0.5,
});

console.log(JSON.stringify(report, null, 2));
