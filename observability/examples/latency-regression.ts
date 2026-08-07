import { detectLatencyRegressions, formatLatencyRegressions } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const now = "2026-08-07T19:00:00.000Z";
const events: ObservationEvent[] = [
  { trace_id: "trace-a", session_id: "session-a", kind: "latency", name: "tool.invoke", tool: "wallet-profiler", ok: true, at: "2026-08-07T12:05:00.000Z", duration_ms: 110 },
  { trace_id: "trace-a", session_id: "session-a", kind: "latency", name: "tool.invoke", tool: "wallet-profiler", ok: true, at: "2026-08-07T12:10:00.000Z", duration_ms: 125 },
  { trace_id: "trace-b", session_id: "session-a", kind: "latency", name: "tool.invoke", tool: "wallet-profiler", ok: true, at: "2026-08-07T18:05:00.000Z", duration_ms: 410 },
  { trace_id: "trace-b", session_id: "session-a", kind: "latency", name: "tool.invoke", tool: "wallet-profiler", ok: true, at: "2026-08-07T18:10:00.000Z", duration_ms: 440 },
  { trace_id: "trace-c", session_id: "session-b", kind: "latency", name: "tool.invoke", tool: "registry-scanner", ok: true, at: "2026-08-07T12:15:00.000Z", duration_ms: 180 },
  { trace_id: "trace-c", session_id: "session-b", kind: "latency", name: "tool.invoke", tool: "registry-scanner", ok: true, at: "2026-08-07T18:15:00.000Z", duration_ms: 200 },
  { trace_id: "trace-d", session_id: "session-b", kind: "latency", name: "tool.invoke", tool: "bad-clock", ok: true, at: "not-a-date", duration_ms: 999 }
];

const report = detectLatencyRegressions(events, {
  now,
  dimension: "tool",
  minSamples: 2,
  thresholdRatio: 2,
  minDeltaMs: 100
});

console.log(formatLatencyRegressions(report, "static demo"));
