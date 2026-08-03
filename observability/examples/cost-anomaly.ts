import { detectCostAnomalies, formatCostAnomalies } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-1",
    session_id: "session-ops",
    turn_id: "turn-1",
    kind: "cost",
    name: "model.tokens",
    ok: true,
    at: "2026-08-02T14:00:00.000Z",
    tool: "planner",
    cost_usd: 0.008
  },
  {
    trace_id: "trace-1",
    session_id: "session-ops",
    turn_id: "turn-1",
    kind: "cost",
    name: "retrieval.embedding",
    ok: true,
    at: "2026-08-02T14:00:01.000Z",
    tool: "knowledge-retriever",
    cost_usd: 0.006
  },
  {
    trace_id: "trace-2",
    session_id: "session-ops",
    turn_id: "turn-4",
    kind: "cost",
    name: "paid-tool.preflight",
    ok: true,
    at: "2026-08-02T14:10:00.000Z",
    tool: "wallet-profiler",
    cost_usd: 0.075
  }
];

const report = detectCostAnomalies(events, {
  dimension: "tool",
  thresholdMultiplier: 2,
  minCostUsd: 0.02
});

console.log(formatCostAnomalies(report, "static demo"));
