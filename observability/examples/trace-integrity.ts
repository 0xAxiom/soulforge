import { auditTraceIntegrity, formatTraceIntegrity } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  event({ name: "agent.turn", turn_id: "turn-1" }),
  event({ name: "wallet.profile", kind: "tool_call", tool: "wallet-profiler", turn_id: "turn-2", parent_turn_id: "turn-1" }),
  event({ name: "receipt.write", kind: "receipt", turn_id: "turn-2", attributes: { receipt_id: "r1", trace_id: "trace-integrity-demo" } }),
  event({ name: "receipt.replay", kind: "receipt", turn_id: "turn-2", attributes: { receipt_id: "r1", trace_id: "trace-integrity-demo" } }),
  event({ name: "broken.clock", at: "yesterday-ish", turn_id: "turn-3" })
];

const report = auditTraceIntegrity(events, {
  requireSessionId: true,
  requireTurnId: true,
  requireReceiptTraceLink: true,
  requireReceiptIds: true,
  requireUniqueReceiptIds: true
});

console.log(formatTraceIntegrity(report, "example trace batch"));

function event(overrides: Partial<ObservationEvent> = {}): ObservationEvent {
  return {
    trace_id: "trace-integrity-demo",
    session_id: "session-1",
    kind: "latency",
    name: "agent.turn",
    ok: true,
    at: "2026-07-28T19:00:00.000Z",
    ...overrides
  };
}
