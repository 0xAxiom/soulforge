import { finalizeResponse } from "../../tools/response-finalizer/src/index.js";
import { scoreResponseFinalizationCoverage } from "../score/response-finalization-coverage.js";

const finalizationReport = finalizeResponse({
  now: "2026-06-01T12:00:00.000Z",
  responseLabel: "x402-paid-handler",
  expected: [
    { key: "payment:receipt", kind: "payment_receipt", maxAgeMs: 30_000 },
    { key: "memory:save-call", kind: "memory_write", maxAgeMs: 30_000 },
    { key: "obs:emit-turn", kind: "observability_emit", maxAgeMs: 30_000 },
    { key: "webhook:audit-copy", kind: "webhook_dispatch", required: false },
  ],
  receipts: [
    { key: "payment:receipt", status: "completed", completedAt: "2026-06-01T11:59:59.000Z", receiptId: "pay_001" },
    { key: "memory:save-call", status: "completed", completedAt: "2026-06-01T11:59:59.000Z", receiptId: "mem_001" },
    { key: "obs:emit-turn", status: "completed", completedAt: "2026-06-01T11:59:59.000Z", receiptId: "obs_001" },
  ],
});

const coverage = scoreResponseFinalizationCoverage(finalizationReport, {
  expectedCompletedEffects: ["payment:receipt", "memory:save-call", "obs:emit-turn"],
  expectedKinds: ["payment_receipt", "memory_write", "observability_emit"],
});

console.log(JSON.stringify({
  passed: coverage.passed,
  score: coverage.score,
  completedEffects: coverage.completedEffects,
  issueCodes: coverage.issues.map((issue) => issue.code),
  receiptKind: finalizationReport.receipt.kind,
}, null, 2));
