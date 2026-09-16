import { describe, expect, it } from "vitest";
import { formatEndpointWorkflowPlan, planEndpointWorkflow } from "./workflow-shape.js";

describe("planEndpointWorkflow", () => {
  it("accepts sequential workflows when reads follow prior writes", () => {
    const plan = planEndpointWorkflow({
      shape: "sequential",
      idempotencyKey: "idem-1",
      retryBudget: 1,
      steps: [
        { id: "fetch", writes: ["document"] },
        { id: "summarize", reads: ["document"], writes: ["summary"] }
      ]
    });

    expect(plan.ok).toBe(true);
    expect(plan.endpointPattern).toContain("chained tool calls");
  });

  it("blocks parallel sibling state dependencies", () => {
    const plan = planEndpointWorkflow({
      shape: "parallel",
      idempotencyKey: "idem-2",
      retryBudget: 0,
      joinStrategy: "all",
      steps: [
        { id: "researcher", writes: ["facts"] },
        { id: "writer", reads: ["facts"], writes: ["draft"] }
      ]
    });

    expect(plan.ok).toBe(false);
    expect(plan.risks.map((risk) => risk.code)).toContain("parallel_state_dependency");
  });

  it("requires loop stop conditions and polling interval for loop endpoints", () => {
    const plan = planEndpointWorkflow({
      shape: "loop",
      idempotencyKey: "idem-3",
      retryBudget: 3,
      steps: [{ id: "poll", writes: ["status"] }]
    });

    expect(plan.ok).toBe(false);
    expect(plan.risks.map((risk) => risk.code)).toEqual(expect.arrayContaining(["missing_stop_condition", "missing_polling_interval"]));
  });

  it("formats operator-facing endpoint workflow plans", () => {
    const plan = planEndpointWorkflow({
      shape: "parallel",
      idempotencyKey: "idem-4",
      retryBudget: 1,
      joinStrategy: "first_success",
      steps: [
        { id: "price-primary", writes: ["quote"] },
        { id: "price-backup", writes: ["backup_quote"] }
      ]
    });

    expect(formatEndpointWorkflowPlan(plan)).toContain("endpoint workflow: parallel");
    expect(formatEndpointWorkflowPlan(plan)).toContain("status: ok");
  });
});
