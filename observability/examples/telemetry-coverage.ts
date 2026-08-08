import { auditTelemetryCoverage, formatTelemetryCoverage } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-complete",
    session_id: "session-build",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "registry.scan",
    tool: "registry-scanner",
    ok: true,
    at: "2026-08-08T14:00:00.000Z"
  },
  {
    trace_id: "trace-complete",
    session_id: "session-build",
    turn_id: "turn-1",
    kind: "latency",
    name: "registry.scan",
    ok: true,
    duration_ms: 184,
    at: "2026-08-08T14:00:01.000Z"
  },
  {
    trace_id: "trace-complete",
    session_id: "session-build",
    turn_id: "turn-1",
    kind: "receipt",
    name: "registry.scan.receipt",
    ok: true,
    attributes: { receipt_id: "receipt-demo", trace_id: "trace-complete" },
    at: "2026-08-08T14:00:02.000Z"
  },
  {
    trace_id: "trace-missing-receipt",
    session_id: "session-build",
    turn_id: "turn-2",
    kind: "tool_call",
    name: "wallet.profile",
    tool: "wallet-profiler",
    ok: true,
    at: "2026-08-08T14:01:00.000Z"
  },
  {
    trace_id: "trace-missing-receipt",
    session_id: "session-build",
    turn_id: "turn-2",
    kind: "latency",
    name: "wallet.profile",
    ok: true,
    duration_ms: 91,
    at: "2026-08-08T14:01:01.000Z"
  }
];

const report = auditTelemetryCoverage(events, [
  { kind: "tool_call", description: "agent acted through an observable tool boundary" },
  { kind: "latency", description: "runtime performance was measured" },
  { kind: "receipt", description: "side effects have a replay artifact" }
]);

console.log(formatTelemetryCoverage(report, "static demo"));
