import { auditModelPolicy, formatModelPolicyReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-safe",
    session_id: "session-a",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-18T12:00:00.000Z",
    cost_usd: 0.012,
    attributes: {
      model: "gpt-5-mini",
      provider: "gateway-primary"
    }
  },
  {
    trace_id: "trace-expensive",
    session_id: "session-a",
    kind: "cost",
    name: "model.call",
    ok: true,
    at: "2026-08-18T12:01:00.000Z",
    cost_usd: 0.11,
    attributes: {
      model: "expensive-reasoner",
      provider: "gateway-primary"
    }
  },
  {
    trace_id: "trace-shadow",
    session_id: "session-b",
    kind: "latency",
    name: "model.call",
    ok: true,
    at: "2026-08-18T12:02:00.000Z",
    attributes: {
      selected_model: "gpt-5-mini",
      provider: "unapproved-shadow-gateway"
    }
  }
];

const report = auditModelPolicy(events, {
  dimension: "session_id",
  allowedModels: ["gpt-5-mini"],
  deniedModels: ["legacy-model"],
  requiredUpstreams: ["gateway-primary"]
});

console.log(formatModelPolicyReport(report, "static demo"));
