import { attributeCosts, formatCostAttribution } from "../src/cost-attribution.js";
import type { ObservationEvent } from "../src/types.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-demo",
    session_id: "session-demo",
    kind: "cost",
    name: "model.tokens",
    ok: true,
    at: "2026-06-26T14:00:00.000Z",
    cost_usd: 0.0125,
    tool: "production-evaluator",
    soul_version: "researcher@1.0.0"
  },
  {
    trace_id: "trace-demo",
    session_id: "session-demo",
    kind: "cost",
    name: "x402.payment",
    ok: true,
    at: "2026-06-26T14:00:03.000Z",
    cost_usd: 0.05,
    usdc_amount: "0.05",
    tool: "wallet-profiler",
    soul_version: "researcher@1.0.0"
  },
  {
    trace_id: "trace-demo",
    session_id: "session-demo",
    kind: "cost",
    name: "model.tokens",
    ok: true,
    at: "2026-06-26T14:00:08.000Z",
    cost_usd: 0.0075,
    tool: "production-evaluator",
    soul_version: "researcher@1.0.0"
  }
];

const report = attributeCosts(events, { dimension: "tool" });
console.log(formatCostAttribution(report, "demo events"));
