import * as fs from "node:fs";
import * as path from "node:path";
import type {
  StepCheckpoint,
  ResumePoint,
  SequenceValidation,
  CheckpointerOptions,
} from "./types.js";

export type { StepCheckpoint, ResumePoint, SequenceValidation, CheckpointerOptions };

function checkpointPath(dir: string, pipelineId: string): string {
  // Sanitize pipeline_id for use as a filename
  const safe = pipelineId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(dir, `${safe}.jsonl`);
}

/**
 * Write a single step checkpoint to the pipeline's JSONL file.
 * Appends one JSON line. Creates the directory and file if needed.
 */
export function writeCheckpoint(
  options: CheckpointerOptions,
  record: StepCheckpoint
): void {
  fs.mkdirSync(options.dir, { recursive: true });
  const filePath = checkpointPath(options.dir, record.pipeline_id);
  const line = JSON.stringify(record) + "\n";
  fs.appendFileSync(filePath, line, "utf8");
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

  // checkpoints.length > 0 is guaranteed by the early return above
  const last = checkpoints[checkpoints.length - 1]!;
  return {
    next_step_index: last.step_index + 1,
    last_checkpoint: last,
    all_checkpoints: checkpoints,
  };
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

  // Check if the sorted sequence is monotonically increasing (no anomalies from sort)
  let out_of_order = false;
  for (let i = 1; i < checkpoints.length; i++) {
    if ((checkpoints[i]?.step_index ?? 0) <= (checkpoints[i - 1]?.step_index ?? 0)) {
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
