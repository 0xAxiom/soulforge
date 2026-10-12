# eval/score/socket-validation-coverage

Deterministic scorer for `tools/socket-validator` results. It verifies that build-time workflow socket validation produced replayable evidence: valid/invalid status, structured errors, structured warnings, issue echoing, and final handoff keys.

Inspired by `research/2026-05-28-haystack.md`: typed component sockets should fail before execution, and evals should prove that the socket check actually exercised the expected boundary.

## Usage

```typescript
import { validateSockets } from "../../tools/socket-validator/src/index.js";
import { scoreSocketValidationCoverage } from "./socket-validation-coverage.js";

const validation = validateSockets(steps, ["request_id"]);
const report = scoreSocketValidationCoverage(validation, {
  expectedWarningCodes: ["OPTIONAL_INPUT_KEY_MISSING"],
  expectedFinalKeys: ["request_id", "document", "facts"],
});
```

## Failure behavior

The scorer fails closed on malformed result objects, invalid issue shapes, missing expected error/warning codes, missing final handoff keys, and invalid validations when `requireValid` is true. Pass `requireValid: false` when the golden intentionally covers a broken workflow.

## Run example

```bash
npx tsx eval/examples/socket-validation-coverage.ts
```

## Tests

```bash
npx vitest run eval/score/socket-validation-coverage.test.ts
```
