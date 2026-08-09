import { buildThroughputDashboard, formatThroughputDashboard } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const now = "2026-08-09T19:00:00.000Z";
const events: ObservationEvent[] = [
  {
    trace_id: "trace-throughput-demo",
    session_id: "session-a",
    kind: "tool_call",
    name: "tool.invoke",
    tool: "wallet-profiler",
    ok: true,
    at: "2026-08-09T18:05:00.000Z"
  },
  {
    trace_id: "trace-throughput-demo",
    session_id: "session-a",
    kind: "tool_call",
    name: "tool.invoke",
    tool: "wallet-profiler",
    ok: false,
    at: "2026-08-09T18:15:00.000Z"
  },
  {
    trace_id: "trace-throughput-demo",
    session_id: "session-b",
    kind: "receipt",
    name: "receipt.write",
    tool: "registry-scanner",
    ok: true,
    at: "2026-08-09T18:45:00.000Z"
  },
  {
    trace_id: "trace-throughput-demo",
    session_id: "session-c",
    kind: "latency",
    name: "agent.turn",
    ok: true,
    at: "not-a-date"
  }
];

const report = buildThroughputDashboard(events, {
  now,
  dimension: "tool",
  windowMs: 60 * 60 * 1000
});

console.log(formatThroughputDashboard(report, "static demo"));
