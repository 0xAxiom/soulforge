import { describe, expect, it } from "vitest";
import { auditToolLatencyBudgets, formatToolLatencyBudgets } from "./tool-latency-budget.js";
import type { ObservationEvent } from "./types.js";

const baseEvent = {
  trace_id: "trace-tool-latency-budget",
  session_id: "session-latency",
  kind: "tool_call" as const,
  name: "tool.invoke",
  ok: true,
  at: "2026-09-01T14:00:00.000Z"
};

describe("auditToolLatencyBudgets", () => {
  it("marks tools within budget when p95 duration is under the configured threshold", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: "wallet-profiler", duration_ms: 80 },
      { ...baseEvent, tool: "wallet-profiler", duration_ms: 95, at: "2026-09-01T14:01:00.000Z" },
      { ...baseEvent, tool: "registry-scanner", duration_ms: 140, at: "2026-09-01T14:02:00.000Z" }
    ];

    const report = auditToolLatencyBudgets(events, [
      { tool: "wallet-profiler", budgetMs: 100 },
      { tool: "registry-scanner", budgetMs: 150 }
    ]);

    expect(report.within_budget_tool_count).toBe(2);
    expect(report.over_budget_tool_count).toBe(0);
    expect(report.buckets.map((bucket) => bucket.status)).toEqual(["within_budget", "within_budget"]);
  });

  it("reports over-budget, missing, and untimed tool calls", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: "bankr", duration_ms: 250 },
      { ...baseEvent, tool: "bankr", at: "2026-09-01T14:03:00.000Z" }
    ];

    const report = auditToolLatencyBudgets(events, [
      { tool: "bankr", budgetMs: 200, minCalls: 2 },
      { tool: "memory-recall", budgetMs: 50 }
    ]);
    const statuses = new Map(report.buckets.map((bucket) => [bucket.tool, bucket.status]));

    expect(statuses.get("bankr")).toBe("over_budget");
    expect(statuses.get("memory-recall")).toBe("missing");
    expect(report.untimed_tool_call_count).toBe(1);
    expect(report.observed_tool_call_count).toBe(2);
  });

  it("can require every timed call to be within budget", () => {
    const events: ObservationEvent[] = [
      { ...baseEvent, tool: "search", duration_ms: 40 },
      { ...baseEvent, tool: "search", duration_ms: 90, at: "2026-09-01T14:04:00.000Z" }
    ];

    const report = auditToolLatencyBudgets(events, [{ tool: "search", budgetMs: 50 }], {
      requireAllCallsWithinBudget: true
    });

    expect(report.buckets[0]?.status).toBe("over_budget");
    expect(report.buckets[0]?.over_budget_calls).toBe(1);
  });

  it("fails closed for invalid budgets and limits", () => {
    expect(() => auditToolLatencyBudgets([], [{ tool: "wallet", budgetMs: -1 }])).toThrow(/non-negative/);
    expect(() => auditToolLatencyBudgets([], [{ tool: "wallet", budgetMs: 1 }, { tool: "wallet", budgetMs: 2 }])).toThrow(/duplicated/);
    expect(() => auditToolLatencyBudgets([], [{ tool: "wallet", budgetMs: 1, minCalls: 0 }])).toThrow(/minCalls/);
    expect(() => auditToolLatencyBudgets([], [{ tool: "wallet", budgetMs: 1 }], { limit: 0 })).toThrow(/limit/);
  });
});

describe("formatToolLatencyBudgets", () => {
  it("renders an operator-facing latency budget summary", () => {
    const report = auditToolLatencyBudgets([
      { ...baseEvent, tool: "wallet-profiler", duration_ms: 125 }
    ], [{ tool: "wallet-profiler", budgetMs: 100, description: "profile before planning" }]);

    const text = formatToolLatencyBudgets(report, "demo");
    expect(text).toContain("SoulForge Tool Latency Budgets — demo");
    expect(text).toContain("wallet-profiler: over_budget");
    expect(text).toContain("profile before planning");
  });
});
