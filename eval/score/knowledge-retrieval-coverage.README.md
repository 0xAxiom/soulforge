# eval/score/knowledge-retrieval-coverage

Deterministic scorer for `tools/knowledge-retriever` outputs. It verifies that retrieval results are useful agent context rather than loose snippets: enough matches, expected document coverage, required matched terms, chunk/document provenance, excerpts, and deterministic score components.

## Usage

```typescript
import { scoreKnowledgeRetrievalCoverage } from "./knowledge-retrieval-coverage.js";

const report = scoreKnowledgeRetrievalCoverage(result, {
  expectedDocumentIds: ["paid-endpoints"],
  requiredMatchedTerms: ["paid", "endpoint", "tool"],
  minMatches: 1,
});
```

## Failure behavior

Missing result objects, malformed result fields, empty matches, absent expected documents, absent matched terms, missing chunk provenance, and missing score components fail closed with typed issue codes.

## Run

```bash
npx tsx eval/examples/knowledge-retrieval-coverage.ts
npx vitest run eval/score/knowledge-retrieval-coverage.test.ts
```

## Research used

`research/2026-05-23-agno.md` separated knowledge from memory. This scorer verifies that the knowledge retriever preserves provenance and ranking evidence before retrieval output enters model context.
