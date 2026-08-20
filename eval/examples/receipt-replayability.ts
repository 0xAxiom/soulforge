import { scoreReceiptReplayability } from "../score/index.js";

const trace = [
  { type: "tool_call", tool: "bankr-swap", trace_id: "trace-42" },
  {
    type: "receipt",
    action_name: "bankr-swap",
    trace_id: "trace-42",
    receipt_id: "swap-rcpt-42",
    idempotency_key: "swap-once-42",
    network: "base"
  },
  { type: "tool_call", tool: "wallet-profiler", trace_id: "trace-42" }
];

const report = scoreReceiptReplayability(trace, {
  economicTools: ["bankr-swap"],
  requiredReceiptFields: ["receipt_id", "idempotency_key", "network"]
});

console.log(JSON.stringify({
  passed: report.passed,
  score: report.score,
  economic_action_count: report.economic_action_count,
  covered_action_count: report.covered_action_count,
  missing_receipt_tools: report.missing_receipt_tools,
  issues: report.issues.map((issue) => issue.code)
}, null, 2));
