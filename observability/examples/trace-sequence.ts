import { buildTraceSequenceReport, formatTraceSequences } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-demo",
    session_id: "session-demo",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "bankr.quote",
    tool: "bankr",
    ok: true,
    at: "2026-08-15T14:00:00.000Z",
    duration_ms: 38
  },
  {
    trace_id: "trace-demo",
    session_id: "session-demo",
    turn_id: "turn-1",
    kind: "receipt",
    name: "bankr.quote.receipt",
    tool: "bankr",
    ok: true,
    at: "2026-08-15T14:00:01.000Z",
    cost_usd: 0.002
  },
  {
    trace_id: "trace-demo",
    session_id: "session-demo",
    turn_id: "turn-2",
    parent_turn_id: "turn-1",
    kind: "error",
    name: "wallet.submit",
    tool: "wallet",
    ok: false,
    at: "2026-08-15T14:00:02.000Z",
    error: { error_class: "DryRunOnly", message: "live mode not enabled" }
  }
];

const report = buildTraceSequenceReport(events, { title: "SoulForge payment dry-run trace" });
console.log(formatTraceSequences(report));
