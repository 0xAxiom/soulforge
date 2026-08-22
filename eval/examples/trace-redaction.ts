import { scoreTraceRedaction } from "../score/index.js";

const report = scoreTraceRedaction([
  {
    type: "tool_call",
    tool: "wallet-profiler",
    arg_keys: ["address"],
    args_sha256: "e3b0c44298fc1c149afbf4c8996fb924",
    trace_id: "trace-safe-1"
  },
  {
    type: "receipt",
    action_name: "wallet-profiler",
    receipt_id: "rcpt-safe-1",
    idempotency_key_hash: "once-safe-1",
    result_summary: "read-only wallet profile generated"
  }
]);

console.log(JSON.stringify({
  passed: report.passed,
  score: report.score,
  event_count: report.event_count,
  issue_count: report.issue_count,
  issues: report.issues.map((issue) => ({ code: issue.code, path: issue.path }))
}, null, 2));
