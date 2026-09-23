import { scoreToolLatencyBudget } from "../score/tool-latency-budget.js";

const report = scoreToolLatencyBudget([
  { type: "tool_result", tool: "registry-scanner", duration_ms: 118 },
  { type: "tool_result", tool: "manifest-fetch", duration_ms: 64 },
  { type: "tool_result", tool: "access-check", started_at: 1_800, ended_at: 1_860 },
], {
  maxToolLatencyMs: 150,
  maxTotalToolLatencyMs: 350,
  budgetsByTool: {
    "manifest-fetch": 100,
    "access-check": 75,
  },
});

console.log(JSON.stringify(report, null, 2));
