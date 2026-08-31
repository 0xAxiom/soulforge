import { buildCostTrendReport, formatCostTrendReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const now = "2026-08-30T20:00:00.000Z";
const events: ObservationEvent[] = [
  {
    trace_id: "trace-cost-trend-demo",
    session_id: "session-ops",
    turn_id: "turn-1",
    kind: "cost",
    name: "model.tokens",
    tool: "planner",
    ok: true,
    at: "2026-08-30T18:20:00.000Z",
    cost_usd: 0.012
  },
  {
    trace_id: "trace-cost-trend-demo",
    session_id: "session-ops",
    turn_id: "turn-2",
    kind: "cost",
    name: "model.tokens",
    tool: "planner",
    ok: true,
    at: "2026-08-30T19:15:00.000Z",
    cost_usd: 0.028
  },
  {
    trace_id: "trace-cost-trend-demo",
    session_id: "session-ops",
    turn_id: "turn-3",
    kind: "cost",
    name: "x402.preflight",
    tool: "wallet-profiler",
    ok: false,
    at: "2026-08-30T19:35:00.000Z",
    cost_usd: 0.041
  },
  {
    trace_id: "trace-cost-trend-demo",
    session_id: "session-ops",
    turn_id: "turn-4",
    kind: "cost",
    name: "bad-clock-cost",
    tool: "registry-scanner",
    ok: true,
    at: "not-a-date",
    cost_usd: 0.02
  }
];

const report = buildCostTrendReport(events, {
  now,
  dimension: "tool",
  windowMs: 60 * 60 * 1000,
  limit: 5
});

console.log(formatCostTrendReport(report, "static demo"));
