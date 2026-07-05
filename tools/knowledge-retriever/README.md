# tools/knowledge-retriever

Deterministic retrieval over an operator-curated document corpus.

This module implements the Agno-inspired distinction between **knowledge** and **memory**: knowledge is source-of-truth material the operator curates (docs, policies, manuals, product references); memory is interaction-derived state about users, sessions, or previous runs. Do not mix them just because both are "retrieval."

## What it does

- Builds a local in-memory `KnowledgeIndex` from `KnowledgeDocument[]`.
- Splits documents into stable chunks with document IDs, titles, URIs, and tags preserved.
- Scores queries with deterministic token overlap + IDF weighting + optional title/tag boosts.
- Returns `KnowledgeMatch[]` with excerpts, matched terms, provenance, and score components.

No network calls. No model calls. No persistence side effects.

## API

```ts
import { buildKnowledgeIndex, retrieveKnowledge } from "./src/index.js";

const index = buildKnowledgeIndex([
  {
    id: "payments",
    title: "Paid endpoint boundary",
    uri: "soulforge://docs/payments",
    tags: ["payments", "x402"],
    content: "An x402-paid endpoint validates payment before executing any paid tool."
  }
]);

const result = retrieveKnowledge("When should the paid tool run?", index, {
  top_k: 3,
  preferred_tags: ["payments"]
});

console.log(result.matches[0]?.document_id); // "payments"
```

## Failure behavior

- Duplicate document IDs throw before indexing.
- Empty titles or content throw before indexing.
- Stopword-only queries return an empty `matches` array.
- `required_tags` filters fail closed: chunks missing every required tag are excluded.

## Replay guarantee

The same documents, query, and options produce the same ranking. Ties sort by stable `chunk_id`.

## Run

```bash
npx tsx tools/knowledge-retriever/examples/demo.ts
npm run test -- tools/knowledge-retriever
```

## Research used

`research/2026-05-23-agno.md` called out that SoulForge needed a named knowledge-retrieval primitive distinct from memory. This module is the runnable boundary for that pattern.
