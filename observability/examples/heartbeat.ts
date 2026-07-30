import { auditHeartbeats, formatHeartbeats } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-cron-a",
    session_id: "session-morning",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "cron.fire",
    ok: true,
    at: "2026-07-30T13:58:00.000Z",
    tool: "soulforge-build"
  },
  {
    trace_id: "trace-cron-a",
    session_id: "session-morning",
    turn_id: "turn-1",
    kind: "receipt",
    name: "receipt.write",
    ok: true,
    at: "2026-07-30T13:59:30.000Z",
    tool: "git"
  },
  {
    trace_id: "trace-eval-old",
    session_id: "session-morning",
    turn_id: "turn-2",
    kind: "latency",
    name: "eval.pass",
    ok: true,
    at: "2026-07-30T12:20:00.000Z",
    tool: "vitest"
  }
];

const report = auditHeartbeats(events, {
  now: "2026-07-30T14:00:00.000Z",
  expectations: [
    { key: "cron.fire", maxAgeMs: 10 * 60 * 1000, description: "build cron fired recently" },
    { key: "receipt.write", maxAgeMs: 5 * 60 * 1000, description: "side effects wrote receipts before exit" },
    { key: "eval.pass", maxAgeMs: 30 * 60 * 1000, description: "eval/build verification is not stale" },
    { key: "telegram.report", maxAgeMs: 10 * 60 * 1000, description: "delivery handoff emitted" }
  ]
});

console.log(formatHeartbeats(report, "static demo"));
