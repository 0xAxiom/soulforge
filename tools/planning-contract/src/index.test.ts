import { describe, expect, it } from "vitest";

import {
  compilePlanningContract,
  compileSoulPlanningContract,
  formatPlanningContract,
} from "./index.js";

describe("planning-contract", () => {
  it("compiles scratchpad planning into GOAP directives", () => {
    const result = compileSoulPlanningContract(`---
name: tool-planner
version: 0.1.0
scope:
  - Plans before calling tools.
planning: scratchpad
---
# Identity
Planner.
`);

    expect(result.ok).toBe(true);
    expect(result.contract?.mode).toBe("scratchpad");
    expect(result.contract?.promptBlock).toContain("goal-oriented plan");
    expect(result.contract?.intervalSteps).toBeNull();
  });

  it("defaults interval planning to three steps and formats a prompt block", () => {
    const result = compilePlanningContract({ name: "code-orchestrator", planning: "interval" });

    expect(result.ok).toBe(true);
    expect(result.contract?.intervalSteps).toBe(3);
    expect(formatPlanningContract(result)).toContain("every 3 action step");
  });

  it("fails closed for invalid planning modes", () => {
    const result = compilePlanningContract({ name: "bad-soul", planning: "vibes" });

    expect(result.ok).toBe(false);
    expect(result.contract).toBeNull();
    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: "invalid_mode", severity: "error" }),
    );
  });

  it("warns when interval steps are declared without interval mode", () => {
    const result = compilePlanningContract({
      name: "scratchpad-soul",
      planning: "scratchpad",
      planning_interval_steps: 5,
    });

    expect(result.ok).toBe(true);
    expect(result.contract?.intervalSteps).toBeNull();
    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: "unused_interval", severity: "warning" }),
    );
  });

  it("rejects out-of-range interval values", () => {
    const result = compilePlanningContract({
      name: "loop-soul",
      planning: "interval",
      planning_interval_steps: 0,
    });

    expect(result.ok).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: "invalid_interval", severity: "error" }),
    );
  });
});
