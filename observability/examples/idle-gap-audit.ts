import { auditIdleGaps, formatIdleGapAudit } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  event("trace-a", "agent.turn.start", "2026-07-14T19:00:00.000Z", { kind: "agent" }),
  event("trace-a", "wallet.profile", "2026-07-14T19:01:00.000Z", { tool: "wallet-profiler", duration_ms: 140 }),
  event("trace-a", "receipt.persisted", "2026-07-14T19:11:30.000Z", { kind: "receipt" }),
  event("trace-b", "agent.turn.start", "2026-07-14T19:00:00.000Z", { kind: "agent" }),
  event("trace-b", "agent.turn.done", "2026-07-14T19:00:12.000Z", { kind: "agent" })
];

const report = auditIdleGaps(events, {
  thresholdMs: 5 * 60 * 1000,
  criticalThresholdMs: 10 * 60 * 1000
});
console.log(formatIdleGapAudit(report, "example run"));

function event(
  traceId: string,
  name: string,
  at: string,
  overrides: Partial<ObservationEvent> = {}
): ObservationEvent {
  return {
    trace_id: traceId,
    session_id: `${traceId}-session`,
    turn_id: "turn-1",
    kind: "tool_call",
    name,
    ok: true,
    at,
    ...overrides
  };
}
