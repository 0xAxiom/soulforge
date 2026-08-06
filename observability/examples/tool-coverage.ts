import { auditToolCoverage, formatToolCoverage } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-coverage-a",
    session_id: "session-build",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "wallet.profile",
    tool: "wallet-profiler",
    ok: true,
    at: "2026-08-06T14:00:00.000Z"
  },
  {
    trace_id: "trace-coverage-a",
    session_id: "session-build",
    turn_id: "turn-2",
    kind: "tool_call",
    name: "registry.scan",
    tool: "registry-scanner",
    ok: false,
    at: "2026-08-06T14:01:00.000Z"
  },
  {
    trace_id: "trace-coverage-a",
    session_id: "session-build",
    turn_id: "turn-3",
    kind: "tool_call",
    name: "debug.extra",
    tool: "scratchpad-debugger",
    ok: true,
    at: "2026-08-06T14:02:00.000Z"
  }
];

const report = auditToolCoverage(events, [
  { tool: "wallet-profiler", description: "required before wallet-personalized planning" },
  { tool: "registry-scanner", description: "required before ERC-8257 tool selection" },
  { tool: "memory", description: "required before cross-session recall" }
]);

console.log(formatToolCoverage(report, "static demo"));
