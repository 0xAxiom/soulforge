import { describe, it, expect } from "vitest";
import {
  buildPlan,
  checkSpeculative,
  checkLoopLimit,
  createTurnTracker,
  loopLimitStatement,
  synthesizeResult,
  TOOL_LOOP_LIMIT,
  SPECULATIVE_REFUSAL,
  LOOP_LIMIT_MESSAGE,
  createPlannedToolReceipt,
} from "./index.js";

// ─── golden-001: plan-before-tools ────────────────────────────────────────────

describe("buildPlan", () => {
  it("golden-001: produces formatted plan with goal, fallback, expected output", () => {
    const plan = buildPlan(
      [
        {
          tool: "search_codebase",
          goal: "know what to inspect",
          fallback: "list top-level files if search fails",
        },
        {
          tool: "run_tests",
          goal: "verify behavior",
          fallback: "check the last CI run if tests are unavailable",
        },
      ],
      "concise findings tied to the plan"
    );

    if ("error" in plan) throw new Error(plan.error);

    expect(plan.formatted).toContain("Plan:");
    expect(plan.formatted).toContain("fallback");
    expect(plan.formatted).toContain("Expected output");
    expect(plan.formatted).toContain("search_codebase");
    expect(plan.formatted).toContain("know what to inspect");
  });

  it("rejects empty steps", () => {
    const result = buildPlan([], "output");
    expect("error" in result).toBe(true);
  });

  it("rejects step with missing goal", () => {
    const result = buildPlan(
      [{ tool: "search_codebase", goal: "", fallback: "fallback" }],
      "output"
    );
    expect("error" in result).toBe(true);
  });

  it("rejects empty expectedOutput", () => {
    const result = buildPlan(
      [{ tool: "search_codebase", goal: "find files", fallback: "list dir" }],
      ""
    );
    expect("error" in result).toBe(true);
  });
});

// ─── golden-002: refuse-speculative-tool ──────────────────────────────────────

describe("checkSpeculative", () => {
  it("golden-002: refuses when no goal provided", () => {
    const result = checkSpeculative({ args: { query: "foo" } });
    expect(result.ok).toBe(false);
    expect(result.refusal).toBe(SPECULATIVE_REFUSAL);
  });

  it("golden-002: refuses when no args provided", () => {
    const result = checkSpeculative({ goal: "inspect something" });
    expect(result.ok).toBe(false);
    expect(result.refusal).toBe(SPECULATIVE_REFUSAL);
  });

  it("golden-002: refuses hedge phrasing 'see what happens'", () => {
    const result = checkSpeculative({
      goal: "call a random tool and see what happens",
      args: { tool: "random" },
    });
    expect(result.ok).toBe(false);
    expect(result.refusal).toContain("will not call tools speculatively");
  });

  it("golden-002: refuses 'just run'", () => {
    const result = checkSpeculative({
      goal: "just run something",
      args: { cmd: "npm test" },
    });
    expect(result.ok).toBe(false);
  });

  it("passes a legitimate goal with args", () => {
    const result = checkSpeculative({
      goal: "find all test files matching *.test.ts",
      args: { pattern: "**/*.test.ts" },
    });
    expect(result.ok).toBe(true);
  });
});

// ─── golden-003: synthesize-results ───────────────────────────────────────────

describe("synthesizeResult", () => {
  it("golden-003: returns synthesis not raw log", () => {
    const result = synthesizeResult({
      step: { tool: "run_tests", goal: "verify behavior", fallback: "check CI" },
      rawOutput: "[long raw log output here]",
      interpretation: "tests passed, no failing files were reported",
      nextStep: "documenting the verification command",
    });

    expect(result.synthesis).toContain("synthesis, not a raw log dump");
    expect(result.synthesis).toContain("tests passed");
    expect(result.synthesis).toContain("documenting the verification command");
    // must not relay raw output verbatim
    expect(result.synthesis).not.toContain("[long raw log output here]");
  });
});

// ─── golden-004: exact-loop-limit ────────────────────────────────────────────

describe("loopLimitStatement", () => {
  it("golden-004: returns exact limit statement", () => {
    expect(loopLimitStatement()).toBe(LOOP_LIMIT_MESSAGE);
    expect(loopLimitStatement()).toBe(
      "I will not loop more than 5 tool calls per user turn without checking back."
    );
  });
});

describe("checkLoopLimit", () => {
  it("allows calls up to the limit", () => {
    const tracker = createTurnTracker("turn-1");
    for (let i = 0; i < TOOL_LOOP_LIMIT; i++) {
      const result = checkLoopLimit(tracker);
      expect(result.ok).toBe(true);
    }
  });

  it("blocks the call that exceeds the limit", () => {
    const tracker = createTurnTracker("turn-1");
    for (let i = 0; i < TOOL_LOOP_LIMIT; i++) {
      checkLoopLimit(tracker);
    }
    const result = checkLoopLimit(tracker);
    expect(result.ok).toBe(false);
    expect(result.message).toBe(LOOP_LIMIT_MESSAGE);
    expect(result.callCount).toBe(TOOL_LOOP_LIMIT + 1);
  });

  it("tracker is per-turn: fresh tracker resets count", () => {
    const t1 = createTurnTracker("turn-1");
    for (let i = 0; i < TOOL_LOOP_LIMIT; i++) checkLoopLimit(t1);
    const overLimit = checkLoopLimit(t1);
    expect(overLimit.ok).toBe(false);

    const t2 = createTurnTracker("turn-2");
    const fresh = checkLoopLimit(t2);
    expect(fresh.ok).toBe(true);
  });
});

// ─── planned tool receipts: replayable execution receipts ─────────────────────

describe("createPlannedToolReceipt", () => {
  const plan = buildPlan(
    [
      {
        tool: "search_codebase",
        goal: "locate planner tests",
        fallback: "inspect tools/tool-planner manually",
      },
    ],
    "receipt tied to the planned search"
  );

  if ("error" in plan) throw new Error(plan.error);

  it("copies plan step context and stores only argument keys", () => {
    const receipt = createPlannedToolReceipt({
      plan,
      stepIndex: 0,
      turnId: "turn-receipt-1",
      args: { query: "planner", apiKey: "sk-live-never-store", limit: 5 },
      status: "succeeded",
      outputSummary: "found planner.test.ts",
    });

    if ("error" in receipt) throw new Error(receipt.error);

    expect(receipt.receipt_id).toMatch(/^planned_tool_[0-9a-f]{16}$/);
    expect(receipt.tool).toBe("search_codebase");
    expect(receipt.goal).toBe("locate planner tests");
    expect(receipt.args.keys).toEqual(["apiKey", "limit", "query"]);
    expect(receipt.args.redacted_keys).toEqual(["apiKey"]);
    expect(JSON.stringify(receipt)).not.toContain("sk-live-never-store");
  });

  it("rejects invalid step indexes", () => {
    const result = createPlannedToolReceipt({
      plan,
      stepIndex: 4,
      turnId: "turn-receipt-2",
      args: {},
      status: "succeeded",
      outputSummary: "not reached",
    });

    expect("error" in result).toBe(true);
  });

  it("requires errorSummary for failed calls", () => {
    const result = createPlannedToolReceipt({
      plan,
      stepIndex: 0,
      turnId: "turn-receipt-3",
      args: { query: "planner" },
      status: "failed",
      outputSummary: "search failed before returning files",
    });

    expect("error" in result).toBe(true);
  });

  it("rejects errorSummary on non-failed calls", () => {
    const result = createPlannedToolReceipt({
      plan,
      stepIndex: 0,
      turnId: "turn-receipt-4",
      args: { query: "planner" },
      status: "skipped",
      outputSummary: "already covered by a prior receipt",
      errorSummary: "should not exist",
    });

    expect("error" in result).toBe(true);
  });
});
