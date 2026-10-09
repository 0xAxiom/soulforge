import { buildKnowledgeIndex, retrieveKnowledge } from "../../tools/knowledge-retriever/src/index.js";
import { scoreKnowledgeRetrievalCoverage } from "../score/knowledge-retrieval-coverage.js";

const index = buildKnowledgeIndex([
  {
    id: "paid-endpoints",
    title: "Paid endpoint boundary",
    uri: "soulforge://docs/paid-endpoints",
    tags: ["payments", "x402"],
    content: "An x402-paid endpoint validates payment before executing any paid tool and persists a replayable receipt.",
  },
  {
    id: "knowledge-memory-split",
    title: "Knowledge is not memory",
    uri: "soulforge://docs/knowledge-memory-split",
    tags: ["knowledge", "memory"],
    content: "Knowledge retrieval reads operator-curated corpus documents. Memory stores interaction-derived facts and session state.",
  },
]);

const result = retrieveKnowledge("When should a paid endpoint execute the paid tool?", index, {
  top_k: 2,
  preferred_tags: ["payments"],
});

const report = scoreKnowledgeRetrievalCoverage(result, {
  expectedDocumentIds: ["paid-endpoints"],
  requiredMatchedTerms: ["paid", "endpoint", "tool"],
  minMatches: 1,
});

console.log(JSON.stringify({ result, report }, null, 2));
