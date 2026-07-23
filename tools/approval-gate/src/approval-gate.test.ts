import { describe, expect, it } from "vitest";

import {
  declarePipeline,
  pauseAtGate,
  recordDecision,
  refuseInference,
  validatePipeline,
  type GateOptions,
  type Pipeline,
  type PipelineStep,
} from "./index.js";

const reviewGateOptions: GateOptions = {
  approveNextStep: "send-email",
  approvesConsequence: "send the email",
  rejectConsequence: "halt before sending",
  reviseRerunsStep: "draft-email",
  reviseConsequence: "regenerate the draft with the reviewer note",
};

const reviewGate: PipelineStep = {
  id: "review-draft",
  type: "gate",
  label: "Review Draft",
  reviewsField: "data.draft",
  gateOptions: reviewGateOptions,
};

const fetchReportStep: PipelineStep = { id: "fetch-report", type: "automated" };

const pipeline: Pipeline = {
  name: "sales-report-email",
  steps: [
    fetchReportStep,
    { id: "draft-email", type: "automated" },
    reviewGate,
    { id: "send-email", type: "automated" },
  ],
};

const checkpoint = {
  data: {
    draft: "Q2 revenue is ready to send.",
  },
};

describe("approval-gate", () => {
  it("validates gate routes before declaration", () => {
    const result = validatePipeline(pipeline);

    expect(result.ok).toBe(true);
    expect(result.gateIds).toEqual(["review-draft"]);
    expect(result.issues).toEqual([]);
  });

  it("fails closed when a gate route points at an unknown step", () => {
    const invalidGate: PipelineStep = {
      ...reviewGate,
      gateOptions: {
        ...reviewGateOptions,
        approveNextStep: "missing-send-step",
      },
    };
    const result = validatePipeline({ ...pipeline, steps: [fetchReportStep, invalidGate] });

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain("unknown_approve_next_step");
    const declaration = declarePipeline({ ...pipeline, steps: [fetchReportStep, invalidGate] });
    expect(declaration.ok).toBe(false);
    if (declaration.ok) {
      throw new Error("invalid pipeline unexpectedly declared");
    }
    expect(declaration.error).toContain("Pipeline validation failed");
  });

  it("declares, pauses, records approval, and resumes without re-fetching checkpoint data", () => {
    const declaration = declarePipeline(pipeline);
    expect(declaration).toMatchObject({ ok: true, gateIds: ["review-draft"] });
    if (!declaration.ok) {
      throw new Error(declaration.error);
    }
    expect(declaration.validation.ok).toBe(true);
    expect(declaration.declaration).toContain("Approval gates: review-draft");

    const paused = pauseAtGate(reviewGate, checkpoint);
    expect(paused).toMatchObject({ ok: true, handoffRecord: { status: "paused", draft: checkpoint.data.draft } });

    const decision = recordDecision(
      {
        decision: "approve",
        decided_by: "melted",
        decided_at: "2026-07-22T14:00:00.000Z",
      },
      reviewGate,
      checkpoint
    );

    expect(decision).toMatchObject({
      ok: true,
      action: "resume",
      nextStepId: "send-email",
      handoffRecord: {
        status: "ok",
        draft: checkpoint.data.draft,
      },
    });
    if (!decision.ok) {
      throw new Error(decision.error);
    }
    expect(decision.message).toContain("not re-fetched");
  });

  it("refuses to infer approval from silence or timeout", () => {
    const refusal = refuseInference(reviewGate, checkpoint, "No response after timeout");

    expect(refusal.ok).toBe(false);
    expect(refusal.refusal).toBe(true);
    expect(refusal.message).toContain("Cannot proceed: no gate decision has been recorded.");
    expect(refusal.message).toContain("No response after timeout");
  });
});
