import { describe, expect, it } from "vitest";
import { formatMemoryPromotionPlan, planMemoryPromotion } from "./promotion.js";

describe("planMemoryPromotion", () => {
  it("plans explicit remember requests as long-term writes", () => {
    const plan = planMemoryPromotion({
      signal: "remember_requested",
      key: "preference:tone",
      value: { tone: "direct" },
      tags: ["profile"],
      traceId: "trace-1",
      sessionId: "session-1",
      turnId: "turn-3"
    });

    expect(plan.ok).toBe(true);
    expect(plan.actions).toEqual([
      {
        type: "long_term_put",
        key: "preference:tone",
        value: { tone: "direct" },
        tags: ["memory", "profile"],
        reason: "User explicitly requested durable memory.",
        trace_id: "trace-1",
        session_id: "session-1",
        turn_id: "turn-3"
      }
    ]);
  });

  it("turns corrections into deletes unless a replacement is supplied", () => {
    const deletion = planMemoryPromotion({ signal: "correction_received", key: "preference:old", reason: "User revoked this." });
    const replacement = planMemoryPromotion({
      signal: "correction_received",
      key: "preference:timezone",
      replacementValue: "America/Los_Angeles"
    });

    expect(deletion.actions[0]).toMatchObject({ type: "long_term_delete", key: "preference:old" });
    expect(replacement.actions[0]).toMatchObject({
      type: "long_term_put",
      key: "preference:timezone",
      value: "America/Los_Angeles",
      tags: ["correction", "memory"]
    });
  });

  it("fails closed when required promotion material is missing", () => {
    const plan = planMemoryPromotion({ signal: "workflow_step_completed", workflowId: "daily-report" });

    expect(plan.ok).toBe(false);
    expect(plan.actions).toEqual([]);
    expect(plan.issues.map((issue) => issue.code)).toEqual(["missing_step_id", "missing_state_snapshot"]);
    expect(formatMemoryPromotionPlan(plan)).toContain("blocked");
  });

  it("plans workflow checkpoints and long-horizon session saves", () => {
    const checkpoint = planMemoryPromotion({
      signal: "workflow_step_completed",
      workflowId: "research-pipeline",
      stepId: "summarize",
      stateSnapshot: { findings: 4 }
    });
    const pause = planMemoryPromotion({
      signal: "long_horizon_pause",
      sessionId: "session-42",
      stateSnapshot: { stage: "awaiting-source" }
    });

    expect(checkpoint.actions[0]).toMatchObject({
      type: "long_term_put",
      key: "checkpoint:research-pipeline:summarize",
      tags: ["checkpoint", "workflow"]
    });
    expect(pause.actions[0]).toMatchObject({ type: "session_save", key: "session-42", tags: ["resume", "session"] });
  });

  it("plans state-block compression with optional recall of the pre-compression summary", () => {
    const plan = planMemoryPromotion({
      signal: "state_block_near_limit",
      stateBlockLabel: "user-context",
      stateBlockCharCount: 1650,
      stateBlockCharLimit: 2000,
      sessionId: "session-9",
      sessionSummary: "Prior user context before compaction."
    });

    expect(plan.ok).toBe(true);
    expect(plan.actions.map((action) => action.type)).toEqual(["summarize_in_place", "recall_add"]);
    expect(formatMemoryPromotionPlan(plan)).toBe(
      "memory promotion state_block_near_limit: summarize_in_place:state-block:user-context, recall_add:recall:session-9"
    );
  });
});
