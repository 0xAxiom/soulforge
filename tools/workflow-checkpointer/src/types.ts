/**
 * Checkpoint record written after each step of a deterministic workflow.
 * Matches the schema declared in souls/examples/deterministic-workflow-soul.md.
 *
 * The ordered checkpoint sequence is authoritative for resume; full_handoff_snapshot
 * is a cache and must not be used as the source of truth.
 */
export interface StepCheckpoint {
  pipeline_id: string;         // idempotency key for the pipeline run
  step_name: string;           // human-readable step name
  step_index: number;          // 0-based; used to detect sequence drift on resume
  output_event_type: string;   // name of the handoff record key written by this step
  output_payload: unknown;     // validated output of this step
  completed_at: string;        // ISO 8601
  wall_time_ms: number;
  full_handoff_snapshot?: unknown; // optional cache; not authoritative
}

export type CheckpointValidationCode =
  | "EMPTY_PIPELINE_ID"
  | "EMPTY_STEP_NAME"
  | "INVALID_STEP_INDEX"
  | "EMPTY_OUTPUT_EVENT_TYPE"
  | "INVALID_COMPLETED_AT"
  | "INVALID_WALL_TIME";

export interface CheckpointValidationIssue {
  code: CheckpointValidationCode;
  message: string;
}

export interface CheckpointValidationResult {
  valid: boolean;
  issues: readonly CheckpointValidationIssue[];
}

/** A non-throwing audit of a persisted JSONL checkpoint log. */
export interface CheckpointLogAudit {
  valid: boolean;
  pipeline_id: string;
  line_count: number;
  checkpoints: readonly StepCheckpoint[];
  issues: readonly CheckpointLogIssue[];
}

export interface CheckpointLogIssue {
  line: number;
  code: "INVALID_JSON" | "INVALID_CHECKPOINT";
  message: string;
  validation_issues?: readonly CheckpointValidationIssue[];
}

export interface ResumePoint {
  next_step_index: number;
  last_checkpoint: StepCheckpoint;
  all_checkpoints: StepCheckpoint[];
}

/** Reconstructed handoff state from the authoritative checkpoint sequence. */
export interface HandoffReconstruction {
  pipeline_id: string;
  valid: boolean;
  state: Readonly<Record<string, unknown>>;
  checkpoint_count: number;
  issues: readonly string[];
}

/** Result of an idempotent checkpoint write attempt. */
export interface CheckpointWriteResult {
  written: boolean;
  reason: "new_checkpoint" | "already_completed";
  checkpoint: StepCheckpoint;
}

/**
 * Recovery plan for a known set of steps after a partial run.
 *
 * This is the LangGraph-style "pending writes" invariant in SoulForge terms:
 * completed step receipts are idempotency records. On resume, callers skip
 * every step whose checkpoint already exists and only run the remaining steps.
 */
export interface PendingWritesRecoveryPlan {
  pipeline_id: string;
  expected_steps: readonly string[];
  completed_steps: readonly string[];
  skipped_steps: readonly string[];
  pending_steps: readonly string[];
  unexpected_steps: readonly string[];
  duplicate_steps: readonly string[];
  can_resume: boolean;
}

export interface SequenceValidation {
  valid: boolean;
  pipeline_id: string;
  checkpoint_count: number;
  gaps: number[];              // step_index values that are missing
  duplicates: number[];        // step_index values that appear more than once
  out_of_order: boolean;
}

export interface CheckpointerOptions {
  /** Directory where JSONL checkpoint files are written. One file per pipeline. */
  dir: string;
}
