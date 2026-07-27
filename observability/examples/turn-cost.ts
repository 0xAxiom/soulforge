import { buildTurnCostReport, formatTurnCostReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-demo",
    session_id: "session-1",
    turn_id: "turn-1",
    kind: "cost",
    name: "model.tokens",
    ok: true,
    at: "2026-07-26T14:00:00.000Z",
    cost_usd: 0.018,
    tool: "planner"
  },
  {
    trace_id: "trace-demo",
    session_id: "session-1",
    turn_id: "turn-1",
    kind: "cost",
    name: "x402.payment",
    ok: true,
    at: "2026-07-26T14:00:03.000Z",
    cost_usd: 0.015,
    usdc_amount: "0.015",
    tool: "wallet-profiler"
  },
  {
    trace_id: "trace-demo",
    session_id: "session-1",
    turn_id: "turn-2",
    kind: "cost",
    name: "model.tokens",
    ok: true,
    at: "2026-07-26T14:01:00.000Z",
    cost_usd: 0.006,
    tool: "summarizer"
  }
];

const report = buildTurnCostReport(events, { budgetUsd: 0.025, limit: 5 });
console.log(formatTurnCostReport(report, "static demo"));
