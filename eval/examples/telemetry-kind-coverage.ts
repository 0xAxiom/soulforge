import { scoreTelemetryKindCoverage } from "../score/telemetry-kind-coverage.js";

const report = scoreTelemetryKindCoverage([
  { trace_id: "trace-paid-1", session_id: "session-a", kind: "tool_call", name: "registry.scan" },
  { trace_id: "trace-paid-1", session_id: "session-a", kind: "latency", name: "registry.scan.latency" },
  { trace_id: "trace-paid-1", session_id: "session-a", kind: "receipt", name: "payment.receipt" },
  { trace_id: "trace-paid-1", session_id: "session-a", kind: "cost", name: "model.cost" }
], {
  expectedKinds: ["tool_call", "latency", "receipt", "cost"],
  dimension: "trace_id"
});

console.log(JSON.stringify(report, null, 2));
