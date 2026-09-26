import { scoreAvailabilitySlo } from "../score/availability-slo.js";

const report = scoreAvailabilitySlo([
  { kind: "endpoint_request", trace_id: "paid-agent", ok: true, duration_ms: 88 },
  { kind: "endpoint_request", trace_id: "paid-agent", status_code: 200, duration_ms: 105 },
  { kind: "tool_call", trace_id: "wallet-profiler", status: "success", latency_ms: 72 }
], {
  minSuccessRate: 1,
  maxLatencyMs: 150,
  requiredScopes: ["paid-agent", "wallet-profiler"]
});

console.log(JSON.stringify(report, null, 2));
