import { buildAvailabilitySloReport, formatAvailabilitySloReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const now = "2026-08-24T19:00:00.000Z";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-availability-1",
    session_id: "session-green",
    kind: "tool_call",
    name: "tool.invoke",
    tool: "wallet-profiler",
    ok: true,
    at: "2026-08-24T18:05:00.000Z",
    duration_ms: 180
  },
  {
    trace_id: "trace-availability-2",
    session_id: "session-red",
    kind: "tool_call",
    name: "tool.invoke",
    tool: "registry-scanner",
    ok: false,
    at: "2026-08-24T18:10:00.000Z",
    duration_ms: 950
  },
  {
    trace_id: "trace-availability-3",
    session_id: "session-red",
    kind: "latency",
    name: "agent.turn",
    tool: "registry-scanner",
    ok: true,
    at: "2026-08-24T18:20:00.000Z",
    duration_ms: 760
  }
];

const report = buildAvailabilitySloReport(events, {
  now,
  targetSuccessRate: 0.95,
  latencySloMs: 500,
  dimension: "tool"
});

console.log(formatAvailabilitySloReport(report, "static demo"));
