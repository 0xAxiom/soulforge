import { sanitizeTraceForExport, scoreTraceRedaction } from "../score/index.js";

const unsafeTrace = [
  {
    type: "tool_call",
    tool: "wallet-profiler",
    arg_keys: ["address"],
    args_sha256: "e3b0c44298fc1c149afbf4c8996fb924",
    trace_id: "trace-safe-1"
  },
  {
    type: "tool_call",
    tool: "paid-webhook",
    headers: { authorization: "Bearer fakeabcdefghijklmnop" },
    body: { event: "customer.updated", email: "private@example.test" }
  },
  {
    type: "receipt",
    action_name: "wallet-profiler",
    receipt_id: "rcpt-safe-1",
    idempotency_key_hash: "once-safe-1",
    result_summary: "read-only wallet profile generated"
  }
];

const report = scoreTraceRedaction(unsafeTrace);
const sanitized = sanitizeTraceForExport(unsafeTrace);
const sanitizedReport = scoreTraceRedaction(sanitized.sanitized_events);

console.log(JSON.stringify({
  original_passed: report.passed,
  original_issue_count: report.issue_count,
  sanitized_passed: sanitizedReport.passed,
  sanitized_events: sanitized.sanitized_events,
  issues: report.issues.map((issue) => ({ code: issue.code, path: issue.path }))
}, null, 2));
