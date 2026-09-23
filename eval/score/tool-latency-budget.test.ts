import { describe, expect, it } from "vitest";
import { scoreToolLatencyBudget } from "./tool-latency-budget.js";

describe("scoreToolLatencyBudget", () => {
  it("passes when all measured tool events stay inside per-tool and total budgets", () => {
    const report = scoreToolLatencyBudget([
      { type: "tool_result", tool: "registry-scanner", duration_ms: 120 },
      { type: "tool_result", tool: "wallet-profiler", latency_ms: 80 },
    ], {
      maxToolLatencyMs: 200,
      maxTotalToolLatencyMs: 250,
      budgetsByTool: { "wallet-profiler": 100 },
    });

    expect(report.passed).toBe(true);
    expect(report.measured_tool_count).toBe(2);
    expect(report.total_latency_ms).toBe(200);
    expect(report.over_budget_count).toBe(0);
  });

  it("flags per-tool budget violations", () => {
    const report = scoreToolLatencyBudget([
      { type: "tool_latency", tool_name: "slow-search", duration_ms: 450 },
    ], { maxToolLatencyMs: 100, minScore: 0.5 });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("tool_budget_exceeded");
    expect(report.observations[0]?.over_budget_ms).toBe(350);
  });

  it("requires duration telemetry for tool calls by default", () => {
    const report = scoreToolLatencyBudget([
      { type: "tool_call", tool: "bankr" },
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_duration");
    expect(report.issues.map((issue) => issue.code)).toContain("no_tool_latency_events");
  });

  it("accepts start/end timestamps as duration evidence", () => {
    const report = scoreToolLatencyBudget([
      {
        type: "tool_result",
        tool: "endpoint-tool",
        started_at: "2026-09-23T14:00:00.000Z",
        ended_at: "2026-09-23T14:00:00.090Z",
      },
    ], { maxToolLatencyMs: 100 });

    expect(report.passed).toBe(true);
    expect(report.max_observed_latency_ms).toBe(90);
  });

  it("parses JSONL traces and reports malformed lines", () => {
    const report = scoreToolLatencyBudget('{"type":"tool_result","tool":"ok","duration_ms":10}\nnot-json');

    expect(report.passed).toBe(false);
    expect(report.measured_tool_count).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
  });
});
