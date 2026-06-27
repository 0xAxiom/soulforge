import { buildLatencyDashboard, formatLatencyDashboard } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  latency("trace-a", "agent.turn", 120, { tool: "research-fetch" }),
  latency("trace-a", "agent.turn", 340, { tool: "research-fetch" }),
  latency("trace-b", "agent.turn", 85, { tool: "draft-writer" }),
  latency("trace-b", "agent.turn", 610, { tool: "draft-writer", ok: false }),
  latency("trace-c", "tool.call", 210, { tool: "wallet-profiler" }),
  latency("trace-c", "tool.call", 275, { tool: "wallet-profiler" })
];

const report = buildLatencyDashboard(events, {
  dimension: "tool",
  sloMs: 250,
  limit: 5
});

console.log(formatLatencyDashboard(report, "example run"));

function latency(
  traceId: string,
  name: string,
  durationMs: number,
  extras: Partial<ObservationEvent> = {}
): ObservationEvent {
  return {
    trace_id: traceId,
    session_id: `${traceId}-session`,
    kind: "latency",
    name,
    ok: true,
    at: "2026-06-26T19:00:00.000Z",
    duration_ms: durationMs,
    ...extras
  };
}
