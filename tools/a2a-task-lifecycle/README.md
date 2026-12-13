# tools/a2a-task-lifecycle

Small, deterministic boundary checks for A2A-compatible endpoints.

## Why

A2A makes pause states (`input-required`, `auth-required`) and terminal states explicit. Endpoints should validate transitions before persisting a task update or returning a structured artifact. This module keeps that check side-effect free and replayable.

## API

```ts
import { planTaskTransition, validateArtifact } from "./src/index.js";

const transition = planTaskTransition("working", "completed");
if (!transition.valid) throw new Error(transition.message);

const artifact = validateArtifact({
  artifactId: "wallet-profile-1",
  parts: [{ kind: "data", data: { network: "base" } }],
});
```

`planTaskTransition()` rejects unknown states, transitions out of terminal states, and unsupported edges. `validateArtifact()` requires a non-empty `artifactId` and at least one typed part (`text`, `data`, or `file.uri`).

## Runnable example

```bash
npx tsx tools/a2a-task-lifecycle/examples/demo.ts
```

## Tests

```bash
npx vitest run tools/a2a-task-lifecycle/src/index.test.ts
```
