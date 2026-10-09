# eval/score/recall-ranking-coverage

Deterministic scorer for `memory/src/recall.ts` query outputs. It verifies that recall is not just a list of text snippets: every result must carry stable ids, composite `score_components`, normalized `score_weights`, provenance, and a `score` that matches the weighted semantic/recency/importance calculation.

Inspired by `research/2026-05-22-crewai.md`: CrewAI's memory retrieval combines semantic similarity, recency, and importance. SoulForge keeps that decision replayable by making the component math visible and eval-checkable.

## Usage

```typescript
import { scoreRecallRankingCoverage } from "./recall-ranking-coverage.js";

const report = scoreRecallRankingCoverage(results, {
  expectedMemoryIds: ["decision-1"],
  minResults: 1,
  minScore: 0.5,
});
```

Failure behavior: missing results, missing expected ids, malformed ids/text, missing score components, unnormalized weights, score/component mismatches, low scores, and missing provenance fail closed with typed issue codes.

## Run example

```bash
npx tsx eval/examples/recall-ranking-coverage.ts
```

## Tests

```bash
npx vitest run eval/score/recall-ranking-coverage.test.ts
```
