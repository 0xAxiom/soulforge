import { buildModelFallbackReport, formatModelFallbackReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-quota",
    session_id: "session-a",
    kind: "cost",
    name: "model.fallback",
    ok: true,
    at: "2026-08-13T19:00:00.000Z",
    cost_usd: 0.012,
    attributes: {
      provider: "gateway-a",
      fallback_from: "writer-large",
      fallback_to: "writer-small",
      fallback_reason: "rate_limit"
    }
  },
  {
    trace_id: "trace-timeout",
    session_id: "session-b",
    kind: "cost",
    name: "model.fallback",
    ok: false,
    at: "2026-08-13T19:01:00.000Z",
    cost_usd: 0.02,
    attributes: {
      provider: "gateway-a",
      fallback_from: "reasoner-large",
      fallback_to: "reasoner-small",
      fallback_reason: "timeout"
    }
  },
  {
    trace_id: "trace-unknown",
    session_id: "session-b",
    kind: "cost",
    name: "model.fallback",
    ok: true,
    at: "2026-08-13T19:02:00.000Z",
    cost_usd: 0.003,
    attributes: {
      fallback_from: "writer-large",
      fallback_to: "writer-small"
    }
  }
];

const bySource = buildModelFallbackReport(events, { dimension: "from_model" });
console.log(formatModelFallbackReport(bySource, "by source model"));
console.log("\n---\n");

const byRoute = buildModelFallbackReport(events, { dimension: "route" });
console.log(formatModelFallbackReport(byRoute, "by fallback route recovery + cost"));
console.log("\n---\n");

const bySession = buildModelFallbackReport(events, { dimension: "session_id" });
console.log(formatModelFallbackReport(bySession, "by session"));
