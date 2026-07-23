/**
 * Example: Sales Report Email Pipeline
 *
 * Demonstrates the full approval-gate lifecycle:
 *   1. declarePipeline — declare all steps + gates before execution
 *   2. pauseAtGate     — pause at review-draft gate, surface draft for review
 *   3. recordDecision  — record an "approve" decision and resume
 *   4. refuseInference — refuse to proceed when silence is offered as approval
 *
 * Run: npx tsx tools/approval-gate/examples/sales-report-email.ts
 */

import { declarePipeline, pauseAtGate, recordDecision, refuseInference, validatePipeline } from "../src/index.js";
import type { Pipeline } from "../src/index.js";

const pipeline: Pipeline = {
  name: "sales-report-email",
  steps: [
    { id: "fetch-report", type: "automated", label: "fetch-report" },
    { id: "draft-email", type: "automated", label: "draft-email" },
    {
      id: "review-draft",
      type: "gate",
      label: "review-draft",
      reviewsField: "data.draft",
      gateOptions: {
        approveNextStep: "send-email",
        approvesConsequence: "send",
        rejectConsequence: "halt",
        reviseRerunsStep: "draft-email",
        reviseConsequence: "re-run draft-email with note",
      },
    },
    { id: "send-email", type: "automated", label: "send-email" },
  ],
};

// ── Phase 1: declare pipeline ─────────────────────────────────────────────────

console.log("=== Phase 1: declarePipeline ===\n");
const validation = validatePipeline(pipeline);
console.log("Validation:", JSON.stringify(validation, null, 2));

const decl = declarePipeline(pipeline);
if (!decl.ok) {
  console.error("ERROR:", decl.error);
  process.exit(1);
}
console.log(decl.declaration);

// ── Phase 2: pipeline runs steps 1+2, reaches gate ───────────────────────────

const checkpoint: Record<string, unknown> = {
  data: {
    draft: "Q2 sales up 18% YoY. Recommend accelerating Q3 targets.",
  },
};

console.log("\n=== Phase 2: pauseAtGate ===\n");
const gateStep = pipeline.steps.find((s) => s.id === "review-draft");
if (!gateStep) {
  console.error("ERROR: review-draft gate not found");
  process.exit(1);
}
const pause = pauseAtGate(gateStep, checkpoint);
if (!pause.ok) {
  console.error("ERROR:", pause.error);
  process.exit(1);
}
console.log(pause.message);
console.log("\nHandoff record:", JSON.stringify(pause.handoffRecord, null, 2));

// ── Phase 3a: refuse inference from silence ───────────────────────────────────

console.log("\n=== Phase 3a: refuseInference ===\n");
const refusal = refuseInference(
  gateStep,
  checkpoint,
  'Third-party assessment ("looks fine" is not a gate decision)'
);
console.log(refusal.message);

// ── Phase 3b: record explicit approval ───────────────────────────────────────

console.log("\n=== Phase 3b: recordDecision (approve) ===\n");
const approved = recordDecision(
  { decision: "approve", decided_by: "alice@example.com", decided_at: "2026-06-14T09:15:00Z" },
  gateStep,
  checkpoint
);
if (!approved.ok) {
  console.error("ERROR:", approved.error);
  process.exit(1);
}
console.log(approved.message);
console.log("\nAction:", approved.action, "| Next step:", approved.nextStepId);

// ── Phase 4: record rejection ─────────────────────────────────────────────────

console.log("\n=== Phase 4: recordDecision (reject) ===\n");
const rejected = recordDecision(
  { decision: "reject", decided_by: "bob@example.com", decided_at: "2026-06-14T09:22:00Z" },
  gateStep,
  checkpoint
);
if (!rejected.ok) {
  console.error("ERROR:", rejected.error);
  process.exit(1);
}
console.log(rejected.message);
console.log("\nAction:", rejected.action);
