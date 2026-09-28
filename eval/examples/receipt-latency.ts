import { scoreReceiptLatency } from "../score/receipt-latency.js";

const trace = [
  { type: "endpoint_request", route: "/api/paid-summary", timestamp: "2026-09-27T19:00:00.000Z" },
  { type: "x402_receipt", receipt_name: "x402", receipt_id: "receipt-demo-1", timestamp: "2026-09-27T19:00:00.060Z" },
  { type: "idempotency_commit", receipt_name: "idempotency", latency_ms: 25 },
  { type: "response_sent", status: 200, timestamp: "2026-09-27T19:00:00.110Z" },
];

const report = scoreReceiptLatency(trace, {
  expectedReceipts: ["x402", { name: "idempotency", maxLatencyMs: 50 }],
  maxReceiptLatencyMs: 100,
});

console.log(JSON.stringify(report, null, 2));
