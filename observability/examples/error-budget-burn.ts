import { buildErrorBudgetBurnReport, formatErrorBudgetBurnReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const now = "2026-09-21T12:00:00.000Z";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-a",
    session_id: "session-a",
    turn_id: "turn-a",
    kind: "tool_call",
    name: "wallet.lookup",
    tool: "wallet-profiler",
    ok: false,
    at: "2026-09-21T11:59:00.000Z"
  },
  {
    trace_id: "trace-a",
    session_id: "session-a",
    turn_id: "turn-a",
    kind: "tool_call",
    name: "wallet.lookup",
    tool: "wallet-profiler",
    ok: true,
    at: "2026-09-21T11:58:00.000Z"
  },
  {
    trace_id: "trace-b",
    session_id: "session-b",
    turn_id: "turn-b",
    kind: "tool_call",
    name: "registry.scan",
    tool: "registry-scanner",
    ok: true,
    at: "2026-09-21T11:45:00.000Z"
  }
];

const report = buildErrorBudgetBurnReport(events, {
  now,
  targetSuccessRate: 0.99,
  pageBurnRate: 10,
  watchBurnRate: 2,
  dimension: "tool"
});

console.log(formatErrorBudgetBurnReport(report, "demo batch"));
