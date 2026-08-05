import { buildSessionHealthReport, formatSessionHealth } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-a",
    session_id: "session-healthy",
    kind: "tool_call",
    name: "wallet.profile",
    tool: "wallet-profiler",
    ok: true,
    at: "2026-08-05T14:00:00.000Z",
    duration_ms: 180,
    cost_usd: 0.001
  },
  {
    trace_id: "trace-b",
    session_id: "session-watch",
    kind: "tool_call",
    name: "registry.scan",
    tool: "registry-scanner",
    ok: true,
    at: "2026-08-05T14:02:00.000Z",
    duration_ms: 1_400,
    cost_usd: 0.008
  },
  {
    trace_id: "trace-b",
    session_id: "session-watch",
    kind: "error",
    name: "registry.scan",
    tool: "registry-scanner",
    ok: false,
    at: "2026-08-05T14:03:00.000Z",
    duration_ms: 2_200,
    cost_usd: 0.011,
    error: {
      error_class: "ManifestFetchFailed",
      message: "Remote manifest returned 500",
      upstream: "agent-registry"
    }
  },
  {
    trace_id: "trace-c",
    kind: "latency",
    name: "agent.turn",
    ok: true,
    at: "2026-08-05T14:04:00.000Z",
    duration_ms: 900
  }
];

const report = buildSessionHealthReport(events, {
  latencySloMs: 1_000,
  budgetUsd: 0.015,
  limit: 5
});

console.log(formatSessionHealth(report, "static demo"));
