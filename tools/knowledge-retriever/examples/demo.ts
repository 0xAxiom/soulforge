import { buildKnowledgeIndex, retrieveKnowledge, type KnowledgeDocument } from "../src/index.js";

const corpus: KnowledgeDocument[] = [
  {
    id: "payments",
    title: "Paid endpoint boundary",
    uri: "soulforge://docs/payments",
    tags: ["payments", "x402"],
    content:
      "An x402-paid endpoint validates payment before executing any paid tool. On success it persists a receipt and emits observability. On failure it returns the payment requirement and does not run side effects.",
  },
  {
    id: "knowledge",
    title: "Knowledge retrieval pattern",
    uri: "soulforge://docs/knowledge",
    tags: ["retrieval", "architecture"],
    content:
      "Knowledge retrieval is for curated corpora such as policies, docs, manuals, and product references. Memory is for facts learned from user interactions and sessions. Keep the two stores separate so recall does not mix user history with source-of-truth documents.",
  },
  {
    id: "evals",
    title: "Eval grounding",
    uri: "soulforge://docs/evals",
    tags: ["eval"],
    content:
      "Golden evals should assert expected behavior and refusal behavior. Retrieval-backed agents should cite the corpus chunk or document id that grounded the answer.",
  },
];

const index = buildKnowledgeIndex(corpus);
const result = retrieveKnowledge("How should an agent answer from policy docs without polluting memory?", index, {
  top_k: 2,
  preferred_tags: ["architecture"],
});

console.log(JSON.stringify(result, null, 2));
