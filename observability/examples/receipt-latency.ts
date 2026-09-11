import { auditReceiptLatency, formatReceiptLatency } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-paid-call",
    session_id: "session-demo",
    kind: "tool_call",
    name: "x402.charge",
    tool: "x402-charge",
    ok: true,
    at: "2026-09-11T14:00:00.000Z",
    usdc_amount: "0.01",
    attributes: { receipt_id: "receipt-fast" }
  },
  {
    trace_id: "trace-paid-call",
    session_id: "session-demo",
    kind: "receipt",
    name: "x402.receipt",
    ok: true,
    at: "2026-09-11T14:00:00.220Z",
    attributes: { receipt_id: "receipt-fast", idempotency_key: "paid-call-1" }
  },
  {
    trace_id: "trace-paid-call",
    session_id: "session-demo",
    kind: "tool_call",
    name: "bankr.swap",
    tool: "bankr",
    ok: true,
    at: "2026-09-11T14:01:00.000Z",
    attributes: { economic: true, idempotency_key: "swap-2" }
  }
];

const report = auditReceiptLatency(events, { budgetMs: 500 });
console.log(formatReceiptLatency(report, "demo paid actions"));
