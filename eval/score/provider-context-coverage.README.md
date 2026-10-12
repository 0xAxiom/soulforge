# eval/score/provider-context-coverage

Deterministic scorer for `tools/provider-context` artifacts. It verifies that Provider context is agent-safe before it enters a model call: expected providers resolved, provider values are typed and serializable, issues are explicit, current-turn context is labeled read-only, and dynamic provider values do not leak into the cacheable static instruction prefix.

## Usage

```typescript
import { scoreProviderContextCoverage } from "./provider-context-coverage.js";

const report = scoreProviderContextCoverage(compiledInstructionContext, {
  expectedProviderNames: ["current_time", "relationship", "feature_flags"],
  forbiddenStaticSubstrings: ["2026-05-26T12:00:00.000Z", "telegram"],
});
```

## Failure behavior

Missing provider context, malformed fields, missing expected providers, unexpected provider issues, absent prompt boundary labels, static/dynamic prompt ordering bugs, and current-turn values embedded in the static prompt fail closed with typed issue codes.

## Run

```bash
npx tsx eval/examples/provider-context-coverage.ts
npx vitest run eval/score/provider-context-coverage.test.ts
```

## Research used

`research/2026-05-26-elizaos.md` introduced provider-style current-turn context; `research/2026-05-20-pydantic-ai.md` informed the static-instructions-before-dynamic-context boundary. This scorer keeps that boundary executable.
