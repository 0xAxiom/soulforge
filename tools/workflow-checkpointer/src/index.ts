import * as fs from "node:fs";
import * as path from "node:path";
import type {
  StepCheckpoint,
  ResumePoint,
  SequenceValidation,
  CheckpointerOptions,
  CheckpointWriteResult,
  PendingWritesRecoveryPlan,
  HandoffReconstruction,
  CheckpointValidationResult,
  CheckpointLogAudit,
  CheckpointLogIssue,
} from "./types.js";

export type {
  StepCheckpoint,
  ResumePoint,
  SequenceValidation,
  CheckpointerOptions,
  CheckpointWriteResult,
  PendingWritesRecoveryPlan,
  HandoffReconstruction,
  CheckpointValidationResult,
  CheckpointLogAudit,
  CheckpointLogIssue,
};

function checkpointPath(dir: string, pipelineId: string): string {
  // Sanitize pipeline_id for use as a filename
  const safe = pipelineId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(dir, `${safe}.jsonl`);
}

/** Validate checkpoint boundary fields before any file write occurs. */
export function validateCheckpoint(record: StepCheckpoint): CheckpointValidationResult {
  const issues: Array<{ code: CheckpointValidationResult["issues"][number]["code"]; message: string }> = [];
  const add = (code: typeof issues[number]["code"], message: string) => issues.push({ code, message });

  if (record.pipeline_id.trim() === "") add("EMPTY_PIPELINE_ID", "pipeline_id must not be empty");
  if (record.step_name.trim() === "") add("EMPTY_STEP_NAME", "step_name must not be empty");
  if (!Number.isInteger(record.step_index) || record.step_index < 0) {
    add("INVALID_STEP_INDEX", "step_index must be a non-negative integer");
  }
  if (record.output_event_type.trim() === "") {
    add("EMPTY_OUTPUT_EVENT_TYPE", "output_event_type must not be empty");
  }
  if (Number.isNaN(Date.parse(record.completed_at))) {
    add("INVALID_COMPLETED_AT", "completed_at must be a valid ISO-8601 date");
  }
  if (!Number.isFinite(record.wall_time_ms) || record.wall_time_ms < 0) {
    add("INVALID_WALL_TIME", "wall_time_ms must be a non-negative finite number");
  }

  return { valid: issues.length === 0, issues };
}

/** Audit a persisted checkpoint log without throwing on corruption. */
export function auditCheckpointLog(
  options: CheckpointerOptions,
  pipelineId: string
): CheckpointLogAudit {
  const filePath = checkpointPath(options.dir, pipelineId);
  if (!fs.existsSync(filePath)) {
    return { valid: true, pipeline_id: pipelineId, line_count: 0, checkpoints: [], issues: [] };
  }

  const checkpoints: StepCheckpoint[] = [];
  const issues: CheckpointLogIssue[] = [];
  const lines = fs.readFileSync(filePath, "utf8").split("\n").filter((line) => line.trim() !== "");

  lines.forEach((line, index) => {
    const lineNumber = index + 1;
    let record: StepCheckpoint;
    try {
      record = JSON.parse(line) as StepCheckpoint;
    } catch (error) {
      issues.push({
        line: lineNumber,
        code: "INVALID_JSON",
        message: error instanceof Error ? error.message : "checkpoint line is not valid JSON"
      });
      return;
    }

    const validation = validateCheckpoint(record);
    if (!validation.valid) {
      issues.push({
        line: lineNumber,
        code: "INVALID_CHECKPOINT",
        message: "checkpoint record failed boundary validation",
        validation_issues: validation.issues
      });
      return;
    }
    checkpoints.push(record);
  });

  return { valid: issues.length === 0, pipeline_id: pipelineId, line_count: lines.length, checkpoints, issues };
}

/**
 * Write a single step checkpoint to the pipeline's JSONL file.
 * Appends one JSON line. Creates the directory and file if needed.
 */
export function writeCheckpoint(
  options: CheckpointerOptions,
  record: StepCheckpoint
): void {
  const validation = validateCheckpoint(record);
  if (!validation.valid) {
    throw new Error(validation.issues.map((issue) => `${issue.code}: ${issue.message}`).join("; "));
  }
  fs.mkdirSync(options.dir, { recursive: true });
  const filePath = checkpointPath(options.dir, record.pipeline_id);
  const line = JSON.stringify(record) + "\n";
  fs.appendFileSync(filePath, line, "utf8");
}

/**
 * Idempotent checkpoint write for resume-safe workflows.
 *
 * If a checkpoint for the same step_name or step_index already exists, this
 * returns the existing receipt and does not append a duplicate. Use this when
 * resuming after a failed batch/super-step: completed sibling steps are skipped
 * instead of re-run, and their checkpoint remains the idempotency record.
 */
export function writeCheckpointOnce(
  options: CheckpointerOptions,
  record: StepCheckpoint
): CheckpointWriteResult {
  const existing = loadCheckpoints(options, record.pipeline_id).find(
    (checkpoint) => checkpoint.step_name === record.step_name || checkpoint.step_index === record.step_index
  );

  if (existing) {
    return {
      written: false,
      reason: "already_completed",
      checkpoint: existing,
    };
  }

  writeCheckpoint(options, record);
  return {
    written: true,
    reason: "new_checkpoint",
    checkpoint: record,
  };
}

/**
 * Load all checkpoints for a pipeline, ordered by step_index ascending.
 * Returns an empty array if no checkpoint file exists.
 */
export function loadCheckpoints(
  options: CheckpointerOptions,
  pipelineId: string
): StepCheckpoint[] {
  const filePath = checkpointPath(options.dir, pipelineId);
  if (!fs.existsSync(filePath)) return [];

  const raw = fs.readFileSync(filePath, "utf8");
  const records: StepCheckpoint[] = [];

  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    records.push(JSON.parse(trimmed) as StepCheckpoint);
  }

  return records.sort((a, b) => a.step_index - b.step_index);
}

/**
 * Determine where to resume after a partial pipeline run.
 * Returns null if no checkpoints exist (pipeline has not started).
 *
 * next_step_index is the 0-based index of the step that should run next.
 * last_checkpoint.output_payload is the input for that step.
 */
export function findResumePoint(
  options: CheckpointerOptions,
  pipelineId: string
): ResumePoint | null {
  const checkpoints = loadCheckpoints(options, pipelineId);
  if (checkpoints.length === 0) return null;

  const last = checkpoints.at(-1);
  if (!last) return null;
  return {
    next_step_index: last.step_index + 1,
    last_checkpoint: last,
    all_checkpoints: checkpoints,
  };
}

/**
 * Rebuild the handoff record from the ordered checkpoint sequence.
 *
 * `full_handoff_snapshot` is intentionally ignored: the ordered checkpoints
 * remain authoritative. Each output event type becomes a named state key.
 * Duplicate event types and sequence defects are surfaced instead of hidden.
 */
export function reconstructHandoff(
  options: CheckpointerOptions,
  pipelineId: string
): HandoffReconstruction {
  const checkpoints = loadCheckpoints(options, pipelineId);
  const state: Record<string, unknown> = {};
  const seen = new Set<string>();
  const issues: string[] = [];

  for (const checkpoint of checkpoints) {
    if (seen.has(checkpoint.output_event_type)) {
      issues.push(`DUPLICATE_OUTPUT_EVENT_TYPE:${checkpoint.output_event_type}`);
    }
    seen.add(checkpoint.output_event_type);
    state[checkpoint.output_event_type] = checkpoint.output_payload;
  }

  const sequence = validateSequence(options, pipelineId);
  if (!sequence.valid) {
    if (sequence.gaps.length > 0) issues.push(`SEQUENCE_GAPS:${sequence.gaps.join(",")}`);
    if (sequence.duplicates.length > 0) issues.push(`SEQUENCE_DUPLICATES:${sequence.duplicates.join(",")}`);
    if (sequence.out_of_order) issues.push("SEQUENCE_OUT_OF_ORDER");
  }

  return {
    pipeline_id: pipelineId,
    valid: issues.length === 0,
    state,
    checkpoint_count: checkpoints.length,
    issues,
  };
}

/**
 * Build a pending-writes recovery plan for a known workflow step list.
 *
 * The returned plan names which steps should be skipped because their receipts
 * already exist, and which steps still need to run. `can_resume` is false only
 * when the checkpoint log contains duplicate or unexpected step names; gaps are
 * allowed because pending steps are precisely what resume will execute.
 */
export function planPendingWritesRecovery(
  options: CheckpointerOptions,
  pipelineId: string,
  expectedSteps: readonly string[]
): PendingWritesRecoveryPlan {
  const checkpoints = loadCheckpoints(options, pipelineId);
  const expected = new Set(expectedSteps);
  const stepCounts = new Map<string, number>();

  for (const checkpoint of checkpoints) {
    stepCounts.set(checkpoint.step_name, (stepCounts.get(checkpoint.step_name) ?? 0) + 1);
  }

  const completed_steps = expectedSteps.filter((step) => stepCounts.has(step));
  const pending_steps = expectedSteps.filter((step) => !stepCounts.has(step));
  const unexpected_steps = [...stepCounts.keys()].filter((step) => !expected.has(step));
  const duplicate_steps = [...stepCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([step]) => step);

  return {
    pipeline_id: pipelineId,
    expected_steps: expectedSteps,
    completed_steps,
    skipped_steps: completed_steps,
    pending_steps,
    unexpected_steps,
    duplicate_steps,
    can_resume: unexpected_steps.length === 0 && duplicate_steps.length === 0,
  };
}

/** True when a step has a completed receipt and should not be re-run. */
export function shouldSkipCompletedStep(
  options: CheckpointerOptions,
  pipelineId: string,
  stepName: string
): boolean {
  return loadCheckpoints(options, pipelineId).some((checkpoint) => checkpoint.step_name === stepName);
}

/**
 * Validate the checkpoint sequence for a pipeline.
 * Detects missing steps, duplicates, and ordering anomalies.
 *
 * A valid sequence has:
 * - No gaps (step indices 0..N-1 all present)
 * - No duplicate step indices
 * - Records stored in step_index order (after sort, monotonically increasing)
 */
export function validateSequence(
  options: CheckpointerOptions,
  pipelineId: string
): SequenceValidation {
  const checkpoints = loadCheckpoints(options, pipelineId);
  const filePath = checkpointPath(options.dir, pipelineId);
  const persistedOrder = fs.existsSync(filePath)
    ? fs.readFileSync(filePath, "utf8")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => (JSON.parse(line) as StepCheckpoint).step_index)
    : [];
  const indexCounts = new Map<number, number>();

  for (const cp of checkpoints) {
    indexCounts.set(cp.step_index, (indexCounts.get(cp.step_index) ?? 0) + 1);
  }

  const maxIndex = checkpoints.length > 0
    ? Math.max(...checkpoints.map((c) => c.step_index))
    : -1;

  const gaps: number[] = [];
  const duplicates: number[] = [];

  for (let i = 0; i <= maxIndex; i++) {
    const count = indexCounts.get(i) ?? 0;
    if (count === 0) gaps.push(i);
    if (count > 1) duplicates.push(i);
  }

  // Preserve append-order evidence before loadCheckpoints sorts for deterministic replay.
  let out_of_order = false;
  for (let i = 1; i < persistedOrder.length; i++) {
    if ((persistedOrder[i] ?? 0) <= (persistedOrder[i - 1] ?? 0)) {
      out_of_order = true;
      break;
    }
  }

  return {
    valid: gaps.length === 0 && duplicates.length === 0 && !out_of_order,
    pipeline_id: pipelineId,
    checkpoint_count: checkpoints.length,
    gaps,
    duplicates,
    out_of_order,
  };
}

/**
 * Delete all checkpoints for a pipeline.
 * Call after successful pipeline completion to clean up.
 */
export function clearCheckpoints(
  options: CheckpointerOptions,
  pipelineId: string
): void {
  const filePath = checkpointPath(options.dir, pipelineId);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}

/**
 * List all pipeline IDs that have checkpoint files in the given directory.
 */
export function listPipelines(options: CheckpointerOptions): string[] {
  if (!fs.existsSync(options.dir)) return [];

  return fs
    .readdirSync(options.dir)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => f.slice(0, -6)); // strip .jsonl
}
