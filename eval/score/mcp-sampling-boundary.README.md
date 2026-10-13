# eval/score/mcp-sampling-boundary

Deterministic scorer for legacy MCP Sampling traces. Sampling can provide model-request capability evidence, but it must not replace typed assertions, replay receipts, refusal decisions, or deterministic stop conditions.

## What it checks

- At least one sampling evidence event is present unless `requireSamplingEvents: false` is set.
- Each sampling event declares host/capability evidence.
- Sampling iterations are bounded by `iteration_cap`, `max_iterations`, or `maxIterations`.
- Requested tool calls and tool results are balanced by id arrays or by count fields.
- Denied/blocked sampled suggestions carry an explicit reason.
- Sampling is not marked as the authoritative score or safety decision.
- Sampling evidence carries a replay receipt id.

## Usage

```ts
import { scoreMcpSamplingBoundary } from "./mcp-sampling-boundary.js";

const report = scoreMcpSamplingBoundary([
  {
    type: "mcp_sampling",
    capability_evidence: { host: "legacy-mcp-host", sampling: true },
    max_iterations: 3,
    iteration_count: 2,
    requested_tool_call_ids: ["call-1"],
    tool_result_ids: ["call-1"],
    sampled_score_authoritative: false,
    receipt_id: "sampling-rcpt-1",
  },
]);
```

## Run example

```bash
npx tsx eval/examples/mcp-sampling-boundary.ts
```

## Tests

```bash
npx vitest run eval/score/mcp-sampling-boundary.test.ts
```

Failure behavior: malformed JSONL, missing capability evidence, missing iteration caps, cap overruns, tool-result imbalance, missing denial reasons, authoritative sampling, and absent replay receipts all fail closed with typed issue codes.
