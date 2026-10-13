# eval/score/response-finalization-coverage

Deterministic scorer for `tools/response-finalizer` reports.

`side-effect-completion` proves trace ordering. This scorer verifies the final pre-response guard artifact itself: the handler received a complete `response_finalization` report, all required effects were completed, blocking finalizer issues are absent, and the report receipt carries replay hashes for the expected-effect set and observed receipts.

## What it checks

- `ok` and `allowedToRespond` are true by default
- required report buckets (`completed`, `missing`, `failed`, `pending`, `skipped`, `issues`) are present
- receipt metadata includes `id`, `kind`, `checkedAt`, counts, and SHA-256 `expectedHash` / `receiptHash`
- `completedRequiredCount` matches `requiredCount`
- caller-declared completed effect keys are present
- optional expected effect kinds have evidence in the report
- blocking finalizer issues fail the eval

## Usage

```ts
import { finalizeResponse } from "../../tools/response-finalizer/src/index.js";
import { scoreResponseFinalizationCoverage } from "./response-finalization-coverage.js";

const report = finalizeResponse({
  expected: [
    { key: "payment:receipt", kind: "payment_receipt" },
    { key: "obs:emit-turn", kind: "observability_emit" },
  ],
  receipts: [
    { key: "payment:receipt", status: "completed", completedAt: "2026-06-01T12:00:00.000Z" },
    { key: "obs:emit-turn", status: "completed", completedAt: "2026-06-01T12:00:00.000Z" },
  ],
  now: "2026-06-01T12:00:00.000Z",
});

const coverage = scoreResponseFinalizationCoverage(report, {
  expectedCompletedEffects: ["payment:receipt", "obs:emit-turn"],
  expectedKinds: ["payment_receipt", "observability_emit"],
});
```

## Run example

```bash
npx tsx eval/examples/response-finalization-coverage.ts
```

## Tests

```bash
npx vitest run eval/score/response-finalization-coverage.test.ts
```

Failure behavior: missing reports, blocked finalization, incomplete required-effect counts, missing expected completions, blocking finalizer issues, malformed fields, and missing replay hashes all fail closed with typed issue codes.
