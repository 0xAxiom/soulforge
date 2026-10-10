# Tool Selection Brief Coverage

Deterministic scorer for planner/tool-selection outputs. It checks that a ranked candidate brief is agent-usable before any tool is placed into model context or dispatched.

The scorer fails closed when a brief omits:

- candidate tool names
- replayable selection reasons
- schema readiness (`schema_readiness.status` or `schema_ready`)
- side-effect class
- dry-run defaults for side-effecting tools
- expected tools required by an eval golden

## Usage

```ts
import { scoreToolSelectionBriefCoverage } from "./tool-selection-brief-coverage.js";

const report = scoreToolSelectionBriefCoverage({
  candidates: [
    {
      tool: "wallet-profiler",
      reason: "Read-only digest fits the planning request.",
      side_effect_class: "read_only",
      schema_readiness: { status: "ready" },
    }
  ]
}, {
  expectedTools: [{ tool: "wallet-profiler", requireReady: true }]
});
```

## Run example

```bash
npx tsx eval/examples/tool-selection-brief-coverage.ts
```

## Tests

```bash
npx vitest run eval/score/tool-selection-brief-coverage.test.ts
```
