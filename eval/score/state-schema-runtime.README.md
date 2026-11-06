# State-schema runtime eval

`scoreStateSchemaRuntime()` bridges the soul `state_schema` contract to JSONL/runtime traces. It validates the final `state`/`state_snapshot`, aggregates keys observed in incremental `writes`, and fails when required declared keys were never written.

This is the eval-side companion to [`tools/state-schema-validator`](../../tools/state-schema-validator/README.md): the tool checks a state object in a live workflow; this scorer makes the same contract replayable in golden traces. The pattern is informed by Haystack's typed `state_schema` contract (`research/2026-05-28-haystack.md`).

```ts
import { scoreStateSchemaRuntime } from "./eval/score/index.js";

const report = scoreStateSchemaRuntime(soulMarkdown, [
  { type: "state_write", writes: ["findings"] },
  { type: "state_snapshot", state: { findings: ["fact"], draft: "ready" } },
]);

if (!report.passed) console.error(report.issues);
```

Trace events can be objects or JSONL. Snapshots use `state`, `state_snapshot`, or `stateSnapshot`; writes can be key arrays or objects. The last snapshot is the one validated, while all events contribute to write coverage.

Run the focused test:

```sh
npm run test -- eval/score/state-schema-runtime.test.ts
```
