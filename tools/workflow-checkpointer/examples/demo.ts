/**
 * Demo: 3-step pipeline with mid-run failure and resume.
 *
 * Simulates the deterministic-workflow-soul pattern:
 *   1. fetch-source     → writes raw_content
 *   2. extract-notes    → reads raw_content, writes structured_notes
 *   3. draft-article    → reads structured_notes, writes draft
 *
 * On first run, step 2 "fails" and the pipeline halts at index 1.
 * On resume, we pick up from step 2 using the last saved payload.
 */

import {
  writeCheckpoint,
  writeCheckpointOnce,
  loadCheckpoints,
  planPendingWritesRecovery,
  findResumePoint,
  validateSequence,
  clearCheckpoints,
  listPipelines,
} from "../src/index.js";
import type { StepCheckpoint } from "../src/index.js";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs";

const DEMO_DIR = path.join(os.tmpdir(), "soulforge-checkpointer-demo");
const PIPELINE_ID = "article-pipeline-demo-001";

// Clean up from previous runs
clearCheckpoints({ dir: DEMO_DIR }, PIPELINE_ID);

function now(): string {
  return new Date().toISOString();
}

function makeCheckpoint(
  step_name: string,
  step_index: number,
  output_event_type: string,
  output_payload: unknown,
  wall_time_ms: number
): StepCheckpoint {
  return {
    pipeline_id: PIPELINE_ID,
    step_name,
    step_index,
    output_event_type,
    output_payload,
    completed_at: now(),
    wall_time_ms,
  };
}

const opts = { dir: DEMO_DIR };

// --- Step 0: fetch-source ---
console.log("Step 0: fetch-source");
writeCheckpoint(opts, makeCheckpoint(
  "fetch-source",
  0,
  "raw_content",
  { raw_content: "Soulforge is a framework for building agent souls..." },
  120
));

// --- Step 1: extract-notes (simulated failure — we stop here) ---
console.log("Step 1: extract-notes — FAILED (halting pipeline)");
// In a real run, the step would fail validation and we'd write a failed sentinel.
// For the demo, we just stop without writing step 1's checkpoint.

// --- Show what's saved ---
console.log("\n=== Checkpoints after partial run ===");
const partial = loadCheckpoints(opts, PIPELINE_ID);
console.log(JSON.stringify(partial, null, 2));

// --- Validate sequence ===
const validation = validateSequence(opts, PIPELINE_ID);
console.log("\n=== Sequence validation ===");
console.log(JSON.stringify(validation, null, 2));
// gaps: [1] because step 1 was never written

// --- Resume ---
const resume = findResumePoint(opts, PIPELINE_ID);
if (resume) {
  console.log(`\n=== Resume from step index ${resume.next_step_index} ===`);
  console.log(`Last completed: ${resume.last_checkpoint.step_name}`);
  console.log(`Input for next step:`, resume.last_checkpoint.output_payload);
}

// --- Pending-writes recovery plan ---
console.log("\n=== Pending writes recovery plan ===");
const recoveryPlan = planPendingWritesRecovery(opts, PIPELINE_ID, [
  "fetch-source",
  "extract-notes",
  "draft-article",
]);
console.log(JSON.stringify(recoveryPlan, null, 2));
const duplicateWrite = writeCheckpointOnce(opts, makeCheckpoint(
  "fetch-source",
  0,
  "raw_content",
  { raw_content: "This would be a duplicate if appended." },
  5
));
console.log("Duplicate receipt write avoided:", duplicateWrite.reason);

// --- Write step 1 (resume execution) ---
console.log("\nResuming: step 1 extract-notes");
writeCheckpoint(opts, makeCheckpoint(
  "extract-notes",
  1,
  "structured_notes",
  { structured_notes: ["Soulforge uses soul primitives", "Agents are defined in markdown"] },
  340
));

// --- Write step 2: draft-article ---
console.log("Running: step 2 draft-article");
writeCheckpoint(opts, makeCheckpoint(
  "draft-article",
  2,
  "draft",
  { draft: "Soulforge makes agent souls portable and inspectable..." },
  890
));

// --- Final validation ---
console.log("\n=== Final sequence validation ===");
const finalValidation = validateSequence(opts, PIPELINE_ID);
console.log(JSON.stringify(finalValidation, null, 2));

// --- List all pipelines ---
console.log("\n=== Pipelines in checkpoint dir ===");
console.log(listPipelines(opts));

// --- Clean up ---
clearCheckpoints(opts, PIPELINE_ID);
fs.rmSync(DEMO_DIR, { recursive: true });
console.log("\nDemo complete. Checkpoints cleaned up.");
