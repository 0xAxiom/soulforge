# tools/response-finalizer

Pre-response side-effect completion guard for agents and endpoints.

Serverless runtimes do not honor intentions after the HTTP response returns. If payment receipts, memory writes, webhook dispatches, or observability emits matter, the caller should prove those effects completed before returning. `response-finalizer` makes that boundary typed and replayable.

## What it does

`finalizeResponse()` compares expected side effects with their receipts and returns a deterministic report:

- missing required effects block the response
- pending/failed/skipped required effects block the response
- completed effects without timestamps block the response
- stale completed receipts block when `maxAgeMs` is set
- optional missing effects are reported but non-blocking
- orphan receipts are reported as non-blocking audit issues
- the finalizer receipt hashes expected effects and observed receipts without exposing payloads

## API

```ts
import { assertCanRespond, finalizeResponse } from "./tools/response-finalizer/src/index.js";

const report = finalizeResponse({
  responseLabel: "x402-paid-handler",
  expected: [
    { key: "payment:receipt", kind: "payment_receipt", maxAgeMs: 30_000 },
    { key: "memory:save-call", kind: "memory_write", maxAgeMs: 30_000 },
    { key: "obs:emit-turn", kind: "observability_emit", maxAgeMs: 30_000 },
    { key: "webhook:audit-copy", kind: "webhook_dispatch", required: false },
  ],
  receipts: [
    { key: "payment:receipt", status: "completed", completedAt: new Date().toISOString(), receiptId: "pay_001" },
    { key: "memory:save-call", status: "completed", completedAt: new Date().toISOString(), receiptId: "mem_001" },
    { key: "obs:emit-turn", status: "completed", completedAt: new Date().toISOString(), receiptId: "obs_001" },
  ],
});

if (!report.allowedToRespond) {
  return new Response(JSON.stringify(report), { status: 500 });
}
```

Use `assertCanRespond()` when a thrown error is preferable to manually checking the report.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `finalizeResponse` | expected effects, effect receipts, optional clock | finalization report + hash receipt | None | Deterministic when `now` is supplied |
| `assertCanRespond` | same | report or thrown blocking reason | None | Same report path as `finalizeResponse` |

## Failure behavior

Blocking issue codes:

- `empty_expected_key`
- `duplicate_expected_key`
- `duplicate_receipt_key`
- `invalid_max_age`
- `missing_required_effect`
- `required_effect_pending`
- `required_effect_failed`
- `required_effect_skipped`
- `required_effect_stale`
- `completed_without_timestamp`
- `invalid_completed_at`

Non-blocking issue code:

- `orphan_receipt`

## Example

```bash
npx tsx tools/response-finalizer/examples/demo.ts
```

Expected shape:

```json
{
  "allowedToRespond": true,
  "completed": ["payment:receipt", "memory:save-call", "obs:emit-turn"],
  "optionalMissing": ["webhook:audit-copy"]
}
```

## Where to use it

Use this at the last line before returning a response from:

- x402-paid endpoints that must persist a payment receipt
- memory-backed handlers that promise durable recall state
- webhook receivers that dispatch audit callbacks
- observability-heavy agents where traces are part of the consumer contract

Do not use it to hide slow work. If the side effect changes user-visible truth, await it, capture its receipt, then call the finalizer.
