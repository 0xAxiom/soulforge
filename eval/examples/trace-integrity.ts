import { scoreTraceIntegrity } from "../score/index.js";

const report = scoreTraceIntegrity([
  {
    type: "turn_start",
    trace_id: "trace-demo",
    session_id: "session-demo",
    turn_id: "turn-1",
    span_id: "root",
    created_at: "2026-01-01T00:00:00.000Z",
    duration_ms: 3
  },
  {
    type: "tool_call",
    trace_id: "trace-demo",
    session_id: "session-demo",
    turn_id: "turn-1",
    span_id: "tool-wallet-profile",
    parent_span_id: "root",
    receipt_id: "receipt-wallet-profile-1",
    created_at: "2026-01-01T00:00:01.000Z",
    duration_ms: 18
  }
]);

console.log(JSON.stringify(report, null, 2));
