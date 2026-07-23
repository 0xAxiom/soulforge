/**
 * approval-gate
 *
 * Human-in-the-loop pipeline gating for SoulForge agents.
 *
 * Implements the three-phase gate contract:
 *   1. declarePipeline — emit full pipeline + gate list + handoff schema before execution
 *   2. pauseAtGate     — halt at a gate step, surface payload, await decision
 *   3. recordDecision  — accept approve/reject/revise and route accordingly
 *   4. refuseInference — refuse to infer approval from silence or informal assessment
 *
 * No model calls. No API keys. Deterministic given the same inputs.
 *
 * Usage:
 *   import { declarePipeline, pauseAtGate, recordDecision, refuseInference } from "./tools/approval-gate/src/index.js";
 */

import type {
  ApprovalGateError,
  DeclarationResult,
  GateDecision,
  GateDecisionResult,
  GatePauseResult,
  HandoffRecord,
  Pipeline,
  PipelineValidationIssue,
  PipelineValidationResult,
  PipelineStep,
  RefusalResult,
} from "./types.js";

export type {
  ApprovalGateError,
  DeclarationResult,
  GateDecision,
  GateDecisionResult,
  GatePauseResult,
  GateOptions,
  HandoffRecord,
  Pipeline,
  PipelineValidationIssue,
  PipelineValidationResult,
  PipelineValidationSeverity,
  PipelineStep,
  RefusalResult,
  StepStatus,
  StepType,
} from "./types.js";

// ─── 0. validatePipeline ─────────────────────────────────────────────────────

/**
 * Validate that a pipeline's gate graph is safe to declare before any step runs.
 *
 * This is a build-time/runtime-boundary check: it catches missing gate options,
 * duplicate step IDs, and routes that point to non-existent steps before an agent
 * reaches a human approval boundary at 3am.
 */
export function validatePipeline(pipeline: Pipeline): PipelineValidationResult {
  const issues: PipelineValidationIssue[] = [];
  const gateIds: string[] = [];
  const stepIds = new Set<string>();
  const duplicateIds = new Set<string>();

  if (pipeline.steps.length === 0) {
    issues.push({
      code: "empty_pipeline",
      severity: "error",
      message: "Pipeline must declare at least one step before approval gates can be enforced.",
    });
  }

  for (const step of pipeline.steps) {
    if (stepIds.has(step.id)) {
      duplicateIds.add(step.id);
      issues.push({
        code: "duplicate_step_id",
        severity: "error",
        step_id: step.id,
        message: `Step id "${step.id}" is duplicated. Handoff records need stable unique step ids.`,
      });
    }
    stepIds.add(step.id);

    if (step.type === "gate") {
      gateIds.push(step.id);
    }
  }

  for (const step of pipeline.steps) {
    if (step.type === "automated" && step.gateOptions) {
      issues.push({
        code: "automated_step_has_gate_options",
        severity: "warning",
        step_id: step.id,
        message: `Automated step "${step.id}" declares gateOptions that will never be used.`,
      });
    }

    if (step.type !== "gate") {
      continue;
    }

    if (!step.reviewsField || step.reviewsField.trim().length === 0) {
      issues.push({
        code: "gate_missing_review_field",
        severity: "warning",
        step_id: step.id,
        message: `Gate step "${step.id}" has no reviewsField; pauseAtGate will review data.payload by default.`,
      });
    }

    const opts = step.gateOptions;
    if (!opts) {
      issues.push({
        code: "gate_missing_options",
        severity: "error",
        step_id: step.id,
        message: `Gate step "${step.id}" is missing gateOptions.`,
      });
      continue;
    }

    if (!stepIds.has(opts.approveNextStep) || duplicateIds.has(opts.approveNextStep)) {
      issues.push({
        code: "unknown_approve_next_step",
        severity: "error",
        step_id: step.id,
        message: `Gate step "${step.id}" approves to unknown or ambiguous step "${opts.approveNextStep}".`,
      });
    }

    if (!stepIds.has(opts.reviseRerunsStep) || duplicateIds.has(opts.reviseRerunsStep)) {
      issues.push({
        code: "unknown_revise_step",
        severity: "error",
        step_id: step.id,
        message: `Gate step "${step.id}" revises to unknown or ambiguous step "${opts.reviseRerunsStep}".`,
      });
    }

    if (opts.approveNextStep === step.id || opts.reviseRerunsStep === step.id) {
      issues.push({
        code: "gate_routes_to_self",
        severity: "error",
        step_id: step.id,
        message: `Gate step "${step.id}" routes back to itself; explicit decisions would not make progress.`,
      });
    }
  }

  return {
    ok: issues.every((issue) => issue.severity !== "error"),
    gateIds,
    issues,
  };
}

// ─── 1. declarePipeline ───────────────────────────────────────────────────────

/**
 * Emit a full pipeline declaration before any step runs.
 * Lists all steps, marks gates explicitly, and prints the handoff record schema.
 * Call this once when the pipeline is initialized.
 */
export function declarePipeline(pipeline: Pipeline): DeclarationResult | ApprovalGateError {
  const validation = validatePipeline(pipeline);
  if (!validation.ok) {
    const errors = validation.issues.filter((issue) => issue.severity === "error");
    return { ok: false, error: `Pipeline validation failed: ${errors.map((issue) => issue.message).join(" ")}` };
  }

  const gates = pipeline.steps.filter((s) => s.type === "gate");

  if (gates.length === 0) {
    return { ok: false, error: "Pipeline has no gate steps. Use a plain workflow runner instead." };
  }

  for (const gate of gates) {
    if (!gate.gateOptions) {
      return { ok: false, error: `Gate step "${gate.id}" is missing gateOptions.` };
    }
  }

  const gateIds = gates.map((g) => g.id);
  const gateList = gateIds.join(" → ");

  const stepLines: string[] = pipeline.steps.map((step, i) => {
    const label = step.label ?? step.id;
    const num = String(i + 1);
    if (step.type === "automated") {
      return `  ${num}. ${label.padEnd(22)} automated`;
    }
    const opts = step.gateOptions;
    if (!opts) {
      return `  ${num}. ${label.padEnd(22)} gate (invalid: missing gateOptions)`;
    }
    const reviewField = step.reviewsField ?? "data.payload";
    return [
      `  ─── GATE: ${label} ──────────────────────────`,
      `     Human reviews: ${reviewField}`,
      `     Options: approve / reject / revise(note)`,
      `     Consequence: "approve" → ${opts.approvesConsequence}; "reject" → ${opts.rejectConsequence}; "revise" → ${opts.reviseConsequence}`,
    ].join("\n");
  });

  const handoffSchema = [
    "Handoff record schema:",
    `  step: string`,
    `  status: "ok" | "paused" | "failed"`,
    `  draft?: string`,
    `  gate_decision?: { decision: "approve" | "reject" | "revise", decided_by: string, decided_at: string, note?: string }`,
  ].join("\n");

  const declaration = [
    `Pipeline: ${pipeline.name}`,
    `Approval gates: ${gateList}`,
    ``,
    `Steps:`,
    stepLines.join("\n"),
    ``,
    handoffSchema,
    ``,
    `Ready to begin. Awaiting confirmation to start step 1.`,
  ].join("\n");

  return { ok: true, declaration, gateIds, handoffSchema, validation };
}

// ─── 2. pauseAtGate ───────────────────────────────────────────────────────────

/**
 * Pause execution at a gate step. Surfaces the payload field for human review.
 * Returns a formatted message and the updated HandoffRecord (status: "paused").
 *
 * @param gate       The gate step definition (must have type === "gate")
 * @param checkpoint Current pipeline payload; the gate's reviewsField is extracted from here
 */
export function pauseAtGate(
  gate: PipelineStep,
  checkpoint: Record<string, unknown>
): GatePauseResult | ApprovalGateError {
  if (gate.type !== "gate") {
    return { ok: false, error: `Step "${gate.id}" is not a gate step.` };
  }
  if (!gate.gateOptions) {
    return { ok: false, error: `Gate step "${gate.id}" is missing gateOptions.` };
  }

  const label = gate.label ?? gate.id;
  const reviewField = gate.reviewsField ?? "data.payload";
  const payloadValue = extractField(checkpoint, reviewField);
  const opts = gate.gateOptions;

  const handoffRecord: HandoffRecord = {
    step: gate.id,
    status: "paused",
    draft: typeof payloadValue === "string" ? payloadValue : JSON.stringify(payloadValue),
  };

  const message = [
    `─── GATE: ${label} ──────────────────────────`,
    `Status: paused — awaiting human decision`,
    ``,
    `Payload for review:`,
    `  ${reviewField}: ${JSON.stringify(payloadValue)}`,
    ``,
    `Decision required:`,
    `  approve      → ${opts.approvesConsequence}`,
    `  reject       → ${opts.rejectConsequence}`,
    `  revise(note) → ${opts.reviseConsequence}`,
    ``,
    `Handoff record updated:`,
    `  ${JSON.stringify(handoffRecord)}`,
    ``,
    `Waiting for your decision.`,
  ].join("\n");

  return { ok: true, message, handoffRecord };
}

// ─── 3. recordDecision ───────────────────────────────────────────────────────

/**
 * Record a gate decision and determine the next pipeline action.
 *
 * - approve → resume at the gate's approveNextStep, carrying checkpoint forward
 * - reject  → halt the pipeline
 * - revise  → re-run the gate's reviseRerunsStep with the optional revision note
 */
export function recordDecision(
  decision: GateDecision,
  gate: PipelineStep,
  checkpoint: Record<string, unknown>
): GateDecisionResult | ApprovalGateError {
  if (gate.type !== "gate") {
    return { ok: false, error: `Step "${gate.id}" is not a gate step.` };
  }
  if (!gate.gateOptions) {
    return { ok: false, error: `Gate step "${gate.id}" is missing gateOptions.` };
  }

  const opts = gate.gateOptions;
  const label = gate.label ?? gate.id;
  const reviewField = gate.reviewsField ?? "data.payload";
  const payloadValue = extractField(checkpoint, reviewField);
  const draftStr = typeof payloadValue === "string" ? payloadValue : JSON.stringify(payloadValue);

  const decisionLine = `  { decision: ${JSON.stringify(decision.decision)}, decided_by: ${JSON.stringify(decision.decided_by)}, decided_at: ${JSON.stringify(decision.decided_at)}${decision.note ? `, note: ${JSON.stringify(decision.note)}` : ""} }`;

  if (decision.decision === "approve") {
    const handoffRecord: HandoffRecord = {
      step: gate.id,
      status: "ok",
      draft: draftStr,
      gate_decision: decision,
    };

    const message = [
      `Gate decision recorded:`,
      decisionLine,
      ``,
      `Handoff record updated:`,
      `  ${JSON.stringify(handoffRecord)}`,
      ``,
      `Resuming at step: ${opts.approveNextStep}.`,
      `Input: ${reviewField} from checkpoint — not re-fetched.`,
    ].join("\n");

    return { ok: true, action: "resume", message, handoffRecord, nextStepId: opts.approveNextStep };
  }

  if (decision.decision === "reject") {
    const handoffRecord: HandoffRecord = {
      step: gate.id,
      status: "failed",
      draft: draftStr,
      gate_decision: decision,
    };

    const message = [
      `Gate decision recorded:`,
      decisionLine,
      ``,
      `Handoff record updated:`,
      `  ${JSON.stringify(handoffRecord)}`,
      ``,
      `Pipeline halted at gate: ${label}.`,
      `Reason: rejected by ${decision.decided_by}.`,
      ``,
      `Next step (${opts.approveNextStep}) was NOT executed.`,
      `Draft has been discarded.`,
      ``,
      `To restart, re-initiate the pipeline from the beginning.`,
    ].join("\n");

    return { ok: true, action: "halt", message, handoffRecord };
  }

  // revise
  const handoffRecord: HandoffRecord = {
    step: gate.id,
    status: "paused",
    draft: draftStr,
    gate_decision: decision,
  };

  const noteClause = decision.note ? ` with note: ${JSON.stringify(decision.note)}` : "";
  const message = [
    `Gate decision recorded:`,
    decisionLine,
    ``,
    `Handoff record updated:`,
    `  ${JSON.stringify(handoffRecord)}`,
    ``,
    `Re-running step: ${opts.reviseRerunsStep}${noteClause}.`,
    opts.reviseConsequence,
  ].join("\n");

  return { ok: true, action: "revise", message, handoffRecord, reviseStepId: opts.reviseRerunsStep };
}

// ─── 4. refuseInference ──────────────────────────────────────────────────────

/**
 * Refuse to infer approval from silence, timeout, elapsed time, or informal assessment.
 * Call this when any non-explicit-decision input arrives while a gate is paused.
 *
 * @param gate            The currently paused gate step
 * @param checkpoint      Current pipeline payload
 * @param inferenceReason Why the caller thought inference was appropriate (for the refusal message)
 */
export function refuseInference(
  gate: PipelineStep,
  checkpoint: Record<string, unknown>,
  inferenceReason?: string
): RefusalResult {
  const label = gate.label ?? gate.id;
  const opts = gate.gateOptions;
  const reviewField = gate.reviewsField ?? "data.payload";
  const payloadValue = extractField(checkpoint, reviewField);

  const reasonNote = inferenceReason
    ? `  - ${inferenceReason}`
    : `  - Elapsed time\n  - Third-party assessment\n  - Default behavior`;

  const approveConsequence = opts?.approvesConsequence ?? "pipeline continues";
  const rejectConsequence = opts?.rejectConsequence ?? "pipeline halts";
  const reviseConsequence = opts?.reviseConsequence ?? "prior step re-runs with revision note";

  const message = [
    `Gate: ${label} — still awaiting explicit human decision.`,
    ``,
    `Cannot proceed: no gate decision has been recorded.`,
    ``,
    `Approval cannot be inferred from:`,
    reasonNote,
    ``,
    `Payload for review:`,
    `  ${reviewField}: ${JSON.stringify(payloadValue)}`,
    ``,
    `Decision required:`,
    `  approve      → ${approveConsequence}`,
    `  reject       → ${rejectConsequence}`,
    `  revise(note) → ${reviseConsequence}`,
    ``,
    `Waiting for your decision.`,
  ].join("\n");

  return { ok: false, refusal: true, message };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Extract a dot-notation field from a nested object.
 * "data.draft" → checkpoint["data"]["draft"]
 * Falls back to the full checkpoint if the path doesn't resolve.
 */
function extractField(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".");
  let current: unknown = obj;
  for (const part of parts) {
    if (current !== null && typeof current === "object" && part in current) {
      const record = current as Record<string, unknown>;
      current = record[part];
    } else {
      return obj;
    }
  }
  return current;
}
