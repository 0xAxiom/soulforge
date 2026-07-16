import { auditReceiptCompleteness, formatReceiptCompleteness } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-paid-1",
    session_id: "session-1",
    kind: "cost",
    name: "x402.payment",
    ok: true,
    at: "2026-07-12T09:00:00.000Z",
    cost_usd: 0.01,
  },
  {
    trace_id: "trace-paid-1",
    session_id: "session-1",
    kind: "receipt",
    name: "x402.payment",
    ok: true,
    at: "2026-07-12T09:00:01.000Z",
    attributes: {
      receipt_id: "rcpt_base_001",
      idempotency_key: "idem-001",
      network: "base",
    },
  },
  {
    trace_id: "trace-paid-2",
    session_id: "session-1",
    kind: "tool_call",
    name: "bankr.swap",
    tool: "bankr",
    ok: true,
    at: "2026-07-12T09:01:00.000Z",
    usdc_amount: "5.00",
  },
];

const report = auditReceiptCompleteness(events, {
  economicTools: ["bankr", "tool-registry"],
});

console.log(formatReceiptCompleteness(report, "static-demo"));
