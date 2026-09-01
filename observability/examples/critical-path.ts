import { buildCriticalPathReport, formatCriticalPathReport } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-critical-path-demo",
    session_id: "session-ops",
    turn_id: "turn-1",
    kind: "agent",
    name: "wallet-analyst.turn",
    ok: true,
    at: "2026-08-31T14:00:00.000Z",
    duration_ms: 120,
    span_id: "root"
  },
  {
    trace_id: "trace-critical-path-demo",
    session_id: "session-ops",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "wallet-profiler.sample-history",
    tool: "wallet-profiler",
    ok: true,
    at: "2026-08-31T14:00:01.000Z",
    duration_ms: 280,
    span_id: "profile",
    parent_span_id: "root"
  },
  {
    trace_id: "trace-critical-path-demo",
    session_id: "session-ops",
    turn_id: "turn-1",
    kind: "guardrail",
    name: "outbound-authority.caveat",
    ok: true,
    at: "2026-08-31T14:00:02.000Z",
    duration_ms: 40,
    span_id: "caveat",
    parent_span_id: "profile"
  },
  {
    trace_id: "trace-critical-path-demo",
    session_id: "session-ops",
    turn_id: "turn-1",
    kind: "generation",
    name: "brief.summarize",
    ok: true,
    at: "2026-08-31T14:00:03.000Z",
    duration_ms: 95,
    span_id: "summary",
    parent_span_id: "root"
  },
  {
    trace_id: "trace-critical-path-demo",
    session_id: "session-ops",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "missing-parent-demo",
    tool: "registry-scanner",
    ok: false,
    at: "2026-08-31T14:00:04.000Z",
    duration_ms: 75,
    span_id: "orphan",
    parent_span_id: "missing"
  }
];

const report = buildCriticalPathReport(events, { limit: 3 });
console.log(formatCriticalPathReport(report, "static demo"));
