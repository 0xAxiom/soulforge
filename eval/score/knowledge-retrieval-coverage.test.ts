import { describe, expect, it } from "vitest";
import { buildKnowledgeIndex, retrieveKnowledge } from "../../tools/knowledge-retriever/src/index.js";
import { scoreKnowledgeRetrievalCoverage } from "./knowledge-retrieval-coverage.js";

const index = buildKnowledgeIndex([
  {
    id: "x402-boundary",
    title: "x402 paid endpoint boundary",
    uri: "soulforge://docs/x402-boundary",
    tags: ["payments", "x402"],
    content: "An x402 paid endpoint validates payment before executing the paid tool and emits replayable payment receipts.",
  },
  {
    id: "memory-boundary",
    title: "Memory versus knowledge",
    uri: "soulforge://docs/memory-boundary",
    tags: ["memory", "knowledge"],
    content: "Knowledge is operator-curated corpus material. Memory is session-derived state about users, wallets, and prior runs.",
  },
]);

describe("scoreKnowledgeRetrievalCoverage", () => {
  it("passes retrieval results with cited chunks, terms, and score components", () => {
    const result = retrieveKnowledge("When does an x402 endpoint validate payment?", index, {
      top_k: 2,
      preferred_tags: ["payments"],
    });

    const report = scoreKnowledgeRetrievalCoverage(result, {
      expectedDocumentIds: ["x402-boundary"],
      requiredMatchedTerms: ["x402", "endpoint", "payment"],
      minMatches: 1,
    });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.issues).toEqual([]);
    expect(report.coveredDocuments).toContain("x402-boundary");
    expect(report.coveredTerms).toEqual(expect.arrayContaining(["x402", "endpoint", "payment"]));
  });

  it("fails closed on empty matches and missing expected evidence", () => {
    const report = scoreKnowledgeRetrievalCoverage({
      query: "the and of",
      matches: [],
      top_k: 3,
      min_score: 0.05,
      corpus_chunks: 2,
      required_tags: [],
    }, {
      expectedDocumentIds: ["x402-boundary"],
      requiredMatchedTerms: ["payment"],
      minMatches: 1,
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "missing_match",
      "missing_expected_document",
      "missing_matched_term",
    ]));
    expect(report.missingDocuments).toEqual(["x402-boundary"]);
    expect(report.missingTerms).toEqual(["payment"]);
  });

  it("requires per-match provenance and deterministic score components", () => {
    const report = scoreKnowledgeRetrievalCoverage({
      query: "payment",
      matches: [{ document_id: "x402-boundary", matched_terms: ["payment"], score: 0.7, tags: [] }],
      top_k: 1,
      min_score: 0.05,
      corpus_chunks: 1,
      required_tags: [],
    }, { expectedDocumentIds: ["x402-boundary"], requiredMatchedTerms: ["payment"] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "missing_field",
      "missing_provenance",
      "missing_score_components",
    ]));
  });
});
