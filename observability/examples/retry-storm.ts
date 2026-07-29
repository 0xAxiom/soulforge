import { detectRetryStorms, formatRetryStorms, type ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-demo",
    session_id: "session-demo",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "registry.scan",
    tool: "registry-scanner",
    ok: false,
    at: "2026-07-29T14:00:00.000Z",
    error: { error_class: "upstream_timeout", message: "registry RPC timeout" }
  },
  {
    trace_id: "trace-demo",
    session_id: "session-demo",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "registry.scan",
    tool: "registry-scanner",
    ok: false,
    at: "2026-07-29T14:00:01.000Z",
    error: { error_class: "upstream_timeout", message: "registry RPC timeout" }
  },
  {
    trace_id: "trace-demo",
    session_id: "session-demo",
    turn_id: "turn-1",
    kind: "error",
    name: "registry.scan",
    tool: "registry-scanner",
    ok: false,
    at: "2026-07-29T14:00:02.000Z",
    error: { error_class: "upstream_timeout", message: "registry RPC timeout" }
  },
  {
    trace_id: "trace-demo",
    session_id: "session-demo",
    turn_id: "turn-2",
    kind: "tool_call",
    name: "wallet.lookup",
    tool: "wallet-profiler",
    ok: true,
    at: "2026-07-29T14:01:00.000Z"
  }
];

const report = detectRetryStorms(events, {
  dimension: "tool",
  minAttempts: 3,
  minFailures: 3,
  windowMs: 5_000
});

console.log(formatRetryStorms(report, "static demo"));
