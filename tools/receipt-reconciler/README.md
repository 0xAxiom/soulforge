# tools/receipt-reconciler

A deterministic, side-effect-free audit for tool actions that require receipts. It catches missing receipt IDs, orphan receipts, duplicate receipt IDs, and action/receipt success conflicts before a report or resume path treats an economic action as complete.

The reconciler is intentionally narrower than observability receipt completeness: it verifies the *pairing invariant* between an action and its receipt, not whether a receipt contains every domain-specific field.

## Example

```ts
import { reconcileReceipts } from "./src/index.js";

const report = reconcileReceipts([
  { kind: "tool_call", name: "swap", receipt_id: "swap-1", ok: true },
  { kind: "receipt", name: "swap.receipt", receipt_id: "swap-1", ok: true },
]);

if (!report.valid) throw new Error(report.missingReceipts.join(", "));
```

Run the included tests:

```bash
npx vitest run tools/receipt-reconciler/src/index.test.ts
```

## Contract

`reconcileReceipts(events)` accepts `tool_call` and `receipt` events with a shared `receipt_id`. The result includes matched IDs and explicit failure buckets:

- `missingReceipts`: action IDs with no receipt
- `orphanReceipts`: receipt IDs with no action
- `duplicateReceiptIds`: IDs with more than one receipt
- `conflicts`: matched pairs where `ok` disagrees

The function never mutates input and performs no I/O.

## Why this exists

An append-only telemetry stream can contain a successful tool call and still lack a consumer-visible receipt. Pair reconciliation makes that gap explicit and fail-closed, which is useful before persistence, replay, handoff, or operator reporting.
