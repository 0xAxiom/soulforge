import { buildErrorDashboard, formatErrorDashboard } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-1",
    session_id: "session-a",
    kind: "tool_call",
    name: "wallet.profile",
    tool: "wallet-profiler",
    ok: true,
    at: "2026-07-13T14:00:00.000Z"
  },
  {
    trace_id: "trace-1",
    session_id: "session-a",
    kind: "error",
    name: "wallet.profile",
    tool: "wallet-profiler",
    ok: false,
    at: "2026-07-13T14:01:00.000Z",
    error: {
      error_class: "RpcTimeout",
      message: "RPC did not respond before the deadline",
      upstream: "base-rpc"
    }
  },
  {
    trace_id: "trace-2",
    session_id: "session-b",
    kind: "error",
    name: "registry.scan",
    tool: "registry-scanner",
    ok: false,
    at: "2026-07-13T14:02:00.000Z",
    error: {
      error_class: "ManifestFetchFailed",
      message: "remote manifest returned 500",
      upstream: "agent-registry"
    }
  },
  {
    trace_id: "trace-3",
    session_id: "session-c",
    kind: "tool_call",
    name: "registry.scan",
    tool: "registry-scanner",
    ok: true,
    at: "2026-07-13T14:03:00.000Z"
  }
];

const dashboard = buildErrorDashboard(events, {
  dimension: "tool",
  limit: 5
});

console.log(formatErrorDashboard(dashboard, "static demo"));
