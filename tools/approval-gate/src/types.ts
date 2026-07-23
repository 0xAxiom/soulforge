/**
 * approval-gate types
 *
 * Human-in-the-loop pipeline gating for SoulForge agents.
 */

// ─── Pipeline definition ──────────────────────────────────────────────────────

export type StepType = "automated" | "gate";

export interface GateOptions {
  /** Step ID that runs when approved */
  approveNextStep: string;
  /** Human-readable consequence of approving */
  approvesConsequence: string;
  /** Human-readable consequence of rejecting (pipeline halts) */
  rejectConsequence: string;
  /** Step ID that re-runs when revise is chosen */
  reviseRerunsStep: string;
  /** Human-readable consequence of revising */
  reviseConsequence: string;
}

export interface PipelineStep {
  /** Stable ID used in handoff records */
  id: string;
  type: StepType;
  /** Human-readable label (defaults to id) */
  label?: string;
  /** For gate steps: which field in the payload to surface for review */
  reviewsField?: string;
  /** Required for gate steps */
  gateOptions?: GateOptions;
}

export interface Pipeline {
  name: string;
  steps: PipelineStep[];
}

export type PipelineValidationSeverity = "error" | "warning";

export interface PipelineValidationIssue {
  readonly code:
    | "empty_pipeline"
    | "duplicate_step_id"
    | "gate_missing_options"
    | "gate_missing_review_field"
    | "unknown_approve_next_step"
    | "unknown_revise_step"
    | "gate_routes_to_self"
    | "automated_step_has_gate_options";
  readonly severity: PipelineValidationSeverity;
  readonly step_id?: string;
  readonly message: string;
}

export interface PipelineValidationResult {
  readonly ok: boolean;
  readonly gateIds: readonly string[];
  readonly issues: readonly PipelineValidationIssue[];
}

// ─── Runtime state ────────────────────────────────────────────────────────────

export type StepStatus = "ok" | "paused" | "failed";

export interface GateDecision {
  decision: "approve" | "reject" | "revise";
  decided_by: string;
  decided_at: string;
  note?: string;
}

export interface HandoffRecord {
  step: string;
  status: StepStatus;
  /** For gate steps: the payload field value captured at gate time */
  draft?: string;
  gate_decision?: GateDecision;
}

// ─── Result types ─────────────────────────────────────────────────────────────

export interface DeclarationResult {
  readonly ok: true;
  /** Formatted pipeline declaration ready to display */
  readonly declaration: string;
  /** List of step IDs that are gates */
  readonly gateIds: readonly string[];
  /** Initial handoff record schema string */
  readonly handoffSchema: string;
  /** Structured validation report for the declared pipeline */
  readonly validation: PipelineValidationResult;
}

export interface GatePauseResult {
  readonly ok: true;
  /** Formatted pause message ready to display */
  readonly message: string;
  /** Updated handoff record */
  readonly handoffRecord: HandoffRecord;
}

export interface GateDecisionResult {
  readonly ok: true;
  readonly action: "resume" | "halt" | "revise";
  /** Formatted message ready to display */
  readonly message: string;
  /** Updated handoff record */
  readonly handoffRecord: HandoffRecord;
  /** If action=resume: the next step ID */
  readonly nextStepId?: string;
  /** If action=revise: the step to re-run */
  readonly reviseStepId?: string;
}

export interface RefusalResult {
  readonly ok: false;
  readonly refusal: true;
  /** Formatted refusal message */
  readonly message: string;
}

export type ApprovalGateError = {
  readonly ok: false;
  readonly error: string;
};
