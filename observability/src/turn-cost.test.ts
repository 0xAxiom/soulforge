import { describe, expect, it } from "vitest";
import { buildTurnCostReport, formatTurnCostReport } from "./turn-cost.js";
import type { ObservationEvent } from "./types.js";

function costEvent(overrides: Partial<ObservationEvent>): ObservationEvent {
  return {
    trace_id: "trace-a",
    session_id: "session-a",
    turn_id: "turn-1",
    kind: "cost",
    name: "model.tokens",
    ok: true,
    at: "2026-07-26T14:00:00.000Z",
    cost_usd: 0.01,
    ...overrides
  };
}

describe("buildTurnCostReport", () => {
  it("groups spend by trace, session, and turn", () => {
    const report = buildTurnCostReport([
      costEvent({ cost_usd: 0.02, usdc_amount: "0.02", tool: "wallet-profiler" }),
      costEvent({ cost_usd: 0.03, usdc_amount: "0.03", tool: "wallet-profiler" }),
      costEvent({ turn_id: "turn-2", cost_usd: 0.005, tool: "registry-scanner" })
    ]);

    expect(report.total_events).toBe(3);
    expect(report.total_cost_usd).toBe(0.055);
    expect(report.total_usdc_amount).toBe(0.05);
    expect(report.buckets[0]).toMatchObject({
      trace_id: "trace-a",
      session_id: "session-a",
      turn_id: "turn-1",
      events: 2,
      total_cost_usd: 0.05,
      total_usdc_amount: 0.05,
      tools: ["wallet-profiler"]
    });
    expect(report.buckets[0]?.percent_of_total_cost).toBeCloseTo(90.909091, 5);
  });

  it("marks turns over a configured budget without hiding limited buckets", () => {
    const report = buildTurnCostReport(
      [
        costEvent({ turn_id: "turn-1", cost_usd: 0.05 }),
        costEvent({ turn_id: "turn-2", cost_usd: 0.03 }),
        costEvent({ turn_id: "turn-3", cost_usd: 0.01 })
      ],
      { budgetUsd: 0.02, limit: 1 }
    );

    expect(report.over_budget_turns).toBe(2);
    expect(report.buckets).toHaveLength(1);
    expect(report.buckets[0]?.turn_id).toBe("turn-1");
    expect(report.buckets[0]?.over_budget).toBe(true);
  });

  it("uses stable unknown labels for missing session and turn ids", () => {
    const report = buildTurnCostReport([costEvent({ session_id: undefined, turn_id: undefined })]);

    expect(report.buckets[0]?.session_id).toBe("unknown-session");
    expect(report.buckets[0]?.turn_id).toBe("unknown-turn");
  });

  it("omits zero-cost events and tolerates malformed USDC amounts", () => {
    const report = buildTurnCostReport([
      costEvent({ cost_usd: 0, usdc_amount: "0" }),
      costEvent({ cost_usd: 0.01, usdc_amount: "not-a-number" })
    ]);

    expect(report.total_events).toBe(1);
    expect(report.total_usdc_amount).toBe(0);
  });

  it("rejects invalid budgets and limits", () => {
    expect(() => buildTurnCostReport([], { budgetUsd: -1 })).toThrow("non-negative");
    expect(() => buildTurnCostReport([], { limit: 0 })).toThrow("positive integer");
  });
});

describe("formatTurnCostReport", () => {
  it("renders a readable per-turn cost summary", () => {
    const report = buildTurnCostReport([costEvent({ tool: "bankr", cost_usd: 0.04 })], { budgetUsd: 0.03 });
    const output = formatTurnCostReport(report, "demo.jsonl");

    expect(output).toContain("SoulForge Turn Cost");
    expect(output).toContain("Budget: $0.030000 per turn (1 over)");
    expect(output).toContain("trace-a/session-a/turn-1");
    expect(output).toContain("tools=bankr");
  });

  it("renders an empty-state message", () => {
    const output = formatTurnCostReport(buildTurnCostReport([]));
    expect(output).toContain("No turn cost events found.");
  });
});
