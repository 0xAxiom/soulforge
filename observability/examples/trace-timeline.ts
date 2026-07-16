import { buildTraceTimeline, formatTraceTimeline } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  event("trace-a", "agent.turn", "2026-07-14T19:00:00.000Z", { turn_id: "turn-1", duration_ms: 120 }),
  event("trace-a", "wallet.profile", "2026-07-14T19:00:01.500Z", {
    turn_id: "turn-1",
    kind: "tool_call",
    tool: "wallet-profiler",
    duration_ms: 340,
    cost_usd: 0.004
  }),
  event("trace-a", "receipt.write", "2026-07-14T19:00:03.000Z", { kind: "receipt", turn_id: "turn-1" }),
  event("trace-b", "agent.turn", "2026-07-14T19:01:00.000Z", { turn_id: "child", parent_turn_id: "missing", ok: false })
];

const report = buildTraceTimeline(events);
console.log(formatTraceTimeline(report, "example run"));

function event(
  traceId: string,
  name: string,
  at: string,
  overrides: Partial<ObservationEvent> = {}
): ObservationEvent {
  return {
    trace_id: traceId,
    session_id: `${traceId}-session`,
    kind: "latency",
    name,
    ok: true,
    at,
    ...overrides
  };
}
