import { auditToolLatencyBudgets, formatToolLatencyBudgets } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-tool-budget-demo",
    session_id: "session-ops",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "wallet-profiler.sample-history",
    tool: "wallet-profiler",
    ok: true,
    at: "2026-09-01T14:00:00.000Z",
    duration_ms: 110
  },
  {
    trace_id: "trace-tool-budget-demo",
    session_id: "session-ops",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "registry-scanner.discover",
    tool: "registry-scanner",
    ok: true,
    at: "2026-09-01T14:00:01.000Z",
    duration_ms: 340
  },
  {
    trace_id: "trace-tool-budget-demo",
    session_id: "session-ops",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "registry-scanner.discover",
    tool: "registry-scanner",
    ok: false,
    at: "2026-09-01T14:00:02.000Z",
    duration_ms: 420
  },
  {
    trace_id: "trace-tool-budget-demo",
    session_id: "session-ops",
    turn_id: "turn-1",
    kind: "tool_call",
    name: "memory.recall",
    tool: "memory-recall",
    ok: true,
    at: "2026-09-01T14:00:03.000Z"
  }
];

const report = auditToolLatencyBudgets(events, [
  { tool: "wallet-profiler", budgetMs: 150, description: "agent profile should be ready before planning" },
  { tool: "registry-scanner", budgetMs: 300, description: "registry context must not dominate turn latency" },
  { tool: "memory-recall", budgetMs: 75, description: "local recall should stay interactive" }
]);

console.log(formatToolLatencyBudgets(report, "static demo"));
