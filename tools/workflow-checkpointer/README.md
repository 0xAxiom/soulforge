# tools/workflow-checkpointer

Persistent step checkpoints for deterministic multi-step pipelines. Implements the checkpoint schema from `souls/examples/deterministic-workflow-soul.md`, named by the LlamaIndex Workflows research (`research/2026-05-27-llamaindex-workflows.md`), with pending-writes recovery from the LangGraph research (`research/2026-05-18-langgraph.md`).

## Why

The deterministic-workflow soul declares a checkpoint schema in prose and a resume contract ("load the last checkpoint, read step_index + 1, do not re-run completed steps"). This module is the TS implementation of that contract: a thin file-backed store that writes one JSONL line per step, validates sequence integrity, and returns the exact resume point.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
|---|---|---|---|---|
| `writeCheckpoint` | dir, `StepCheckpoint` | void | JSONL append | One line per step, append-only |
| `writeCheckpointOnce` | dir, `StepCheckpoint` | `CheckpointWriteResult` | JSONL append only when missing | Existing receipts prevent duplicate execution |
| `planPendingWritesRecovery` | dir, pipelineId, expected steps | `PendingWritesRecoveryPlan` | None | Names completed steps to skip and pending steps to run |
| `shouldSkipCompletedStep` | dir, pipelineId, step name | boolean | None | Receipt existence acts as idempotency guard |
| `loadCheckpoints` | dir, pipelineId | `StepCheckpoint[]` ordered by step_index | None | Deterministic sort on step_index |
| `findResumePoint` | dir, pipelineId | `ResumePoint \| null` | None | next_step_index = last.step_index + 1 |
| `reconstructHandoff` | dir, pipelineId | `HandoffReconstruction` | None | Rebuilds named state from ordered outputs; reports duplicate keys/sequence defects |
| `validateSequence` | dir, pipelineId | `SequenceValidation` | None | Reports gaps, duplicates, out-of-order |
| `validateCheckpoint` | `StepCheckpoint` | `CheckpointValidationResult` | None | Rejects malformed records before persistence |
| `clearCheckpoints` | dir, pipelineId | void | JSONL delete | Idempotent |
| `listPipelines` | dir | `string[]` | None | Reads `.jsonl` filenames |

## Checkpoint schema

```ts
interface StepCheckpoint {
  pipeline_id: string;         // idempotency key — prevents double-execution on resume
  step_name: string;
  step_index: number;          // 0-based; gaps detected by validateSequence
  output_event_type: string;   // name of the handoff record key this step writes
  output_payload: unknown;     // validated output; input for step N+1 on resume
  completed_at: string;        // ISO 8601
  wall_time_ms: number;
  full_handoff_snapshot?: unknown; // optional cache; ordered sequence is authoritative
}
```

The `full_handoff_snapshot` field may hold the full pipeline state at that point. It is a cache only — the authoritative resume state is always reconstructed from the ordered checkpoint sequence.

## Pending writes recovery

LangGraph's pending-writes recovery pattern says that when sibling steps run in a batch and one fails, completed siblings must not be re-run on resume. In SoulForge, the checkpoint receipt is the idempotency record.

```ts
import {
  planPendingWritesRecovery,
  writeCheckpointOnce,
  shouldSkipCompletedStep,
} from "./tools/workflow-checkpointer/src/index.js";

const expected = ["fetch-source", "extract-notes", "draft-article"];
const plan = planPendingWritesRecovery(opts, "pipeline-run-abc123", expected);

for (const step of plan.pending_steps) {
  if (shouldSkipCompletedStep(opts, "pipeline-run-abc123", step)) continue;
  // run step, then persist its receipt once
  writeCheckpointOnce(opts, checkpointFor(step));
}
```

`plan.can_resume` is `false` when the log contains duplicate or unexpected step receipts. Missing expected steps are not a failure: they are exactly the pending work resume should execute.

## Usage

Before resuming from a persisted file, callers can audit it without throwing:

```ts
import { auditCheckpointLog } from "./tools/workflow-checkpointer/src/index.js";

const audit = auditCheckpointLog({ dir: ".checkpoints" }, "research-run");
if (!audit.valid) {
  console.error(audit.issues); // exact 1-based lines and validation failures
  return; // fail closed; do not resume from partially trusted state
}
```

`auditCheckpointLog` returns valid parsed records plus `INVALID_JSON` or
`INVALID_CHECKPOINT` issues. It is intentionally separate from
`loadCheckpoints`, which remains the fast trusted-read path for existing callers.

```ts
import {
  writeCheckpoint,
  findResumePoint,
  validateSequence,
  clearCheckpoints,
} from "./tools/workflow-checkpointer/src/index.js";

const opts = { dir: "/tmp/my-pipeline-checkpoints" };

// After each step completes:
writeCheckpoint(opts, {
  pipeline_id: "pipeline-run-abc123",
  step_name: "fetch-source",
  step_index: 0,
  output_event_type: "raw_content",
  output_payload: { raw_content: "..." },
  completed_at: new Date().toISOString(),
  wall_time_ms: 120,
});

// On resume after failure:
const resume = findResumePoint(opts, "pipeline-run-abc123");
if (resume) {
  const nextIndex = resume.next_step_index;         // which step to run
  const input = resume.last_checkpoint.output_payload; // what to feed it
  console.log(`Resuming from step ${nextIndex}`);
}

// Validate sequence integrity before resuming:
const seq = validateSequence(opts, "pipeline-run-abc123");
if (!seq.valid) {
  console.error("Gaps:", seq.gaps, "Duplicates:", seq.duplicates);
}

// On resume, reconstruct the named handoff instead of passing an opaque payload:
const handoff = reconstructHandoff(opts, "pipeline-run-abc123");
if (!handoff.valid) throw new Error(`Ambiguous checkpoint state: ${handoff.issues.join(", ")}`);
console.log(handoff.state.raw_content, handoff.state.structured_notes);

// Clean up on success:
clearCheckpoints(opts, "pipeline-run-abc123");
```

`validateSequence` preserves the JSONL append order while `loadCheckpoints` sorts records for deterministic reconstruction. This means a log written as step 1 then step 0 is reported as `out_of_order` instead of being silently normalized away.

## Storage

One JSONL file per pipeline, named `<pipeline_id>.jsonl` with special characters replaced by `_`. Append-only during a run; deleted on `clearCheckpoints`. No database, no dependencies beyond Node.js built-ins.

## Run example

```bash
cd ~/Github/0xAxiom/soulforge
npx tsx tools/workflow-checkpointer/examples/demo.ts
```

The demo simulates a 3-step pipeline with a mid-run failure at step 1, shows the partial checkpoint state, demonstrates resume from step 1, and runs `validateSequence` before and after.

## Connection to soul primitives

- **`deterministic-workflow-soul.md`** — declares the checkpoint schema and resume contract this module implements. The soul body says "After each step, emit a checkpoint record that could be replayed from that point" — this is that record.
- **`research/2026-05-27-llamaindex-workflows.md`** — named the pattern `WorkflowCheckpointer` and showed the minimal checkpoint shape `{ step_name, output_event_type, output_event_payload, completed_at }`. This module extends that with `pipeline_id`, `step_index`, and `wall_time_ms`.
