/**
 * Run: npx tsx tools/response-finalizer/examples/demo.ts
 */
import { finalizeResponse } from "../src/index.js";

const report = finalizeResponse({
  now: "2026-10-02T14:00:00.000Z",
  responseLabel: "x402-paid-handler",
  expected: [
    { key: "payment:receipt", kind: "payment_receipt", maxAgeMs: 30_000 },
    { key: "memory:save-call", kind: "memory_write", maxAgeMs: 30_000 },
    { key: "obs:emit-turn", kind: "observability_emit", maxAgeMs: 30_000 },
    { key: "webhook:audit-copy", kind: "webhook_dispatch", required: false },
  ],
  receipts: [
    { key: "payment:receipt", status: "completed", completedAt: "2026-10-02T13:59:58.000Z", receiptId: "pay_001" },
    { key: "memory:save-call", status: "completed", completedAt: "2026-10-02T13:59:59.000Z", receiptId: "mem_001" },
    { key: "obs:emit-turn", status: "completed", completedAt: "2026-10-02T13:59:59.500Z", receiptId: "obs_001" },
  ],
});

console.log(JSON.stringify({
  allowedToRespond: report.allowedToRespond,
  completed: report.completed,
  optionalMissing: report.optionalMissing,
  receipt: report.receipt,
}, null, 2));
