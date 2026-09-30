import { scoreEconomicActionBoundary } from "../score/economic-action-boundary.js";

const report = scoreEconomicActionBoundary([
  { trace_id: "paid-tool", kind: "spend_cap_check", tool: "x402-charge", status: "passed" },
  { trace_id: "paid-tool", kind: "x402_verified", tool: "x402-charge", status: "passed" },
  { trace_id: "paid-tool", kind: "economic_tool_call", tool: "x402-charge", mode: "live", idempotency_key: "charge-demo-1" },
  { trace_id: "paid-tool", kind: "economic_receipt", tool: "x402-charge", receipt_id: "receipt-demo-1" }
], {
  expectedActions: [
    { tool: "x402-charge", minCalls: 1, requireCapCheck: true, requirePaymentBeforeCall: true, requireReceiptAfterCall: true }
  ]
});

console.log(JSON.stringify(report, null, 2));
