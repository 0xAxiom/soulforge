import { describe, expect, it } from "vitest";
import { auditModelRoutingBudget, formatModelRoutingBudget } from "./model-routing-budget.js";
import type { ObservationEvent } from "./types.js";

const baseEvent: ObservationEvent = {
  trace_id: "trace-1",
  session_id: "session-1",
  kind: "generation",
  name: "model.call",
  ok: true,
  at: "2026-08-21T00:00:00.000Z"
};

function event(overrides: Partial<ObservationEvent>): ObservationEvent {
  return { ...baseEvent, ...overrides };
}

describe("auditModelRoutingBudget", () => {
  it("audits per-agent model allocations with deterministic buckets", () => {
    const report = auditModelRoutingBudget([
      event({ attributes: { model: "gpt-5-mini", agent_role: "search" }, cost_usd: 0.01 }),
      event({ attributes: { model: "gpt-5.5", agent_role: "search" }, cost_usd: 0.20 }),
      event({ attributes: { model: "gpt-5.5", agent_role: "orchestrator" }, cost_usd: 0.30 })
    ], {
      roleBudgets: [
        { role: "search", allowedModels: ["gpt-5-mini"], maxCostUsd: 0.05 },
        { role: "orchestrator", allowedModels: ["gpt-5.5"], maxCostUsd: 0.50 }
      ]
    });

    expect(report.event_count).toBe(3);
    expect(report.violation_count).toBe(2);
    expect(report.disallowed_model_count).toBe(1);
    expect(report.over_budget_count).toBe(1);
    expect(report.buckets[0]?.key).toBe("search");
    expect(report.buckets[0]?.models).toEqual([
      { name: "gpt-5-mini", count: 1 },
      { name: "gpt-5.5", count: 1 }
    ]);
  });

  it("fails closed for missing and unknown agent roles when budgets exist", () => {
    const report = auditModelRoutingBudget([
      event({ attributes: { model: "cheap" } }),
      event({ attributes: { model: "cheap", agent_role: "critic" } })
    ], {
      roleBudgets: [{ role: "search", allowedModels: ["cheap"] }]
    });

    expect(report.missing_role_count).toBe(1);
    expect(report.unknown_role_count).toBe(1);
    expect(report.violation_count).toBe(2);
  });

  it("counts malformed routing fields without inventing role or model values", () => {
    const report = auditModelRoutingBudget([
      event({ attributes: { model: 123, agent_role: "search" } }),
      event({ attributes: { model: "cheap", agent_role: "   " } })
    ], {
      roleBudgets: [{ role: "search", allowedModels: ["cheap"] }]
    });

    expect(report.malformed_field_count).toBe(2);
    expect(report.disallowed_model_count).toBe(1);
    expect(report.missing_role_count).toBe(1);
  });

  it("preserves omitted bucket counts when limiting output", () => {
    const report = auditModelRoutingBudget([
      event({ attributes: { model: "a", agent_role: "alpha" }, cost_usd: 0.01 }),
      event({ attributes: { model: "b", agent_role: "beta" }, cost_usd: 0.02 })
    ], { limit: 1 });

    expect(report.bucket_count).toBe(2);
    expect(report.omitted_bucket_count).toBe(1);
    expect(report.buckets).toHaveLength(1);
  });

  it("formats a human-readable budget receipt", () => {
    const report = auditModelRoutingBudget([
      event({ attributes: { model: "gpt-5-mini", agent_role: "search" }, cost_usd: 0.01 })
    ]);

    expect(formatModelRoutingBudget(report, "demo")).toContain("SoulForge Model Routing Budget — demo");
  });
});
