import { describe, expect, it } from "vitest";
import { buildKnowledgeIndex, retrieveKnowledge, type KnowledgeDocument } from "./index.js";

const docs: KnowledgeDocument[] = [
  {
    id: "payment-boundary",
    title: "x402 payment boundary",
    uri: "docs://payments/x402",
    tags: ["payments", "base"],
    content:
      "Paid endpoints must verify x402 payment before executing tools. Persist a receipt after successful payment validation. Never run the paid tool first.",
  },
  {
    id: "memory-vs-knowledge",
    title: "Knowledge is not memory",
    uri: "docs://architecture/knowledge",
    tags: ["retrieval", "architecture"],
    content:
      "Knowledge retrieval reads curated reference documents. Memory stores user and session facts accumulated during interaction. Do not write corpus facts into user memory.",
  },
  {
    id: "observability",
    title: "Observability receipts",
    tags: ["telemetry"],
    content:
      "Agents that move money emit JSONL telemetry with trace identifiers, latency, cost, and receipts so actions can be replayed.",
  },
];

describe("knowledge-retriever", () => {
  it("retrieves the most relevant curated document with provenance", () => {
    const index = buildKnowledgeIndex(docs);
    const result = retrieveKnowledge("Should I execute the tool before x402 payment validation?", index, { top_k: 2 });

    expect(result.matches[0]?.document_id).toBe("payment-boundary");
    expect(result.matches[0]?.uri).toBe("docs://payments/x402");
    expect(result.matches[0]?.matched_terms).toContain("x402");
    expect(result.matches[0]?.score_components.idf_score).toBeGreaterThan(0);
  });

  it("keeps knowledge retrieval distinct from session memory via tag filters", () => {
    const index = buildKnowledgeIndex(docs);
    const result = retrieveKnowledge("Where should curated corpus facts live?", index, {
      required_tags: ["architecture"],
      top_k: 5,
    });

    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]?.document_id).toBe("memory-vs-knowledge");
    expect(result.matches[0]?.tags).toContain("architecture");
  });

  it("applies preferred tag boost without hiding score components", () => {
    const index = buildKnowledgeIndex(docs);
    const neutral = retrieveKnowledge("receipts telemetry trace", index, { top_k: 1 });
    const boosted = retrieveKnowledge("receipts telemetry trace", index, { top_k: 1, preferred_tags: ["telemetry"] });

    expect(neutral.matches[0]?.document_id).toBe("observability");
    expect(boosted.matches[0]?.score).toBeGreaterThan(neutral.matches[0]?.score ?? 0);
    expect(boosted.matches[0]?.score_components.tag_boost).toBe(0.1);
  });

  it("fails closed on duplicate document ids", () => {
    expect(() => buildKnowledgeIndex([docs[0]!, { ...docs[0]!, title: "duplicate" }])).toThrow(
      /Duplicate knowledge document id/
    );
  });

  it("returns no matches for stopword-only queries", () => {
    const index = buildKnowledgeIndex(docs);
    expect(retrieveKnowledge("the and for that this", index).matches).toEqual([]);
  });
});
