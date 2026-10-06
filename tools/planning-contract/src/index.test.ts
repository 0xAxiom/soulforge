import { describe, expect, it } from "vitest";

import {
  compilePlanningContract,
  compileSoulPlanningContract,
  draftScratchpadPlan,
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

  it("drafts a replayable scratchpad action plan from declared subgoals", () => {
    const result = draftScratchpadPlan({
      goal: "Answer the user with verified endpoint status.",
      knownFacts: ["Endpoint claims must be checked live.", " ", "No public repo links."],
      subgoals: [
        { id: "inspect", goal: "Collect local endpoint contract facts." },
        { id: "verify", goal: "Exercise the endpoint and capture receipts." },
      ],
      actions: [
        {
          id: "a1",
          subgoalId: "inspect",
          description: "Read the endpoint manifest schema.",
          toolName: "read_file",
          reason: "The manifest schema defines what status fields can be trusted.",
          reads: ["endpoints/src/contracts.ts"],
          writes: ["manifest-field-list"],
        },
        {
          id: "a2",
          subgoalId: "verify",
          description: "Run the endpoint test fixture.",
          toolName: "terminal",
          reason: "Live execution is the receipt for the status claim.",
          reads: ["manifest-field-list"],
          writes: ["verification-receipt"],
        },
      ],
      fallback: "If verification fails, report the blocker instead of publishing the claim.",
    });

    expect(result.ok).toBe(true);
    expect(result.plan?.knownFacts).toEqual(["Endpoint claims must be checked live.", "No public repo links."]);
    expect(result.plan?.promptBlock).toContain("<scratch_pad>");
    expect(result.plan?.promptBlock).toContain("a2 [verify] Run the endpoint test fixture.");
    expect(result.plan?.promptBlock).toContain("fallback: If verification fails");
  });

  it("fails closed when scratchpad tool actions are not tied to subgoals and reasons", () => {
    const result = draftScratchpadPlan({
      goal: "Ship safely.",
      subgoals: [{ id: "inspect", goal: "Inspect state." }],
      actions: [
        {
          id: "a1",
          subgoalId: "missing",
          description: "Call a tool because it might help.",
          toolName: "terminal",
          reason: "",
        },
      ],
      fallback: "Stop.",
    });

    expect(result.ok).toBe(false);
    expect(result.plan).toBeNull();
    expect(result.issues.map((issue) => issue.code)).toEqual([
      "unknown_subgoal",
      "missing_action_reason",
      "speculative_action",
    ]);
  });
});
