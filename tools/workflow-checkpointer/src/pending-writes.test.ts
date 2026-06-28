import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearCheckpoints,
  loadCheckpoints,
  planPendingWritesRecovery,
  shouldSkipCompletedStep,
  writeCheckpoint,
  writeCheckpointOnce,
} from "./index.js";
import type { StepCheckpoint } from "./index.js";

const PIPELINE_ID = "pending-writes-test";
let dir: string;

function checkpoint(step_name: string, step_index: number): StepCheckpoint {
  return {
    pipeline_id: PIPELINE_ID,
    step_name,
    step_index,
    output_event_type: `${step_name}_done`,
    output_payload: { step_name },
    completed_at: "2026-06-28T00:00:00.000Z",
    wall_time_ms: 10,
  };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "soulforge-pending-writes-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("pending writes recovery", () => {
  it("plans skip-vs-run steps from completed checkpoint receipts", () => {
    writeCheckpoint({ dir }, checkpoint("fetch-source", 0));
    writeCheckpoint({ dir }, checkpoint("extract-notes", 1));

    const plan = planPendingWritesRecovery({ dir }, PIPELINE_ID, [
      "fetch-source",
      "extract-notes",
      "draft-article",
    ]);

    expect(plan.can_resume).toBe(true);
    expect(plan.skipped_steps).toEqual(["fetch-source", "extract-notes"]);
    expect(plan.pending_steps).toEqual(["draft-article"]);
    expect(plan.unexpected_steps).toEqual([]);
    expect(plan.duplicate_steps).toEqual([]);
  });

  it("writes idempotently so completed sibling steps are not duplicated on resume", () => {
    const first = writeCheckpointOnce({ dir }, checkpoint("fetch-source", 0));
    const second = writeCheckpointOnce({ dir }, checkpoint("fetch-source", 0));

    expect(first).toMatchObject({ written: true, reason: "new_checkpoint" });
    expect(second).toMatchObject({ written: false, reason: "already_completed" });
    expect(loadCheckpoints({ dir }, PIPELINE_ID)).toHaveLength(1);
    expect(shouldSkipCompletedStep({ dir }, PIPELINE_ID, "fetch-source")).toBe(true);
    expect(shouldSkipCompletedStep({ dir }, PIPELINE_ID, "draft-article")).toBe(false);
  });

  it("marks unsafe recovery when checkpoint log has duplicate or unexpected step receipts", () => {
    writeCheckpoint({ dir }, checkpoint("fetch-source", 0));
    writeCheckpoint({ dir }, checkpoint("fetch-source", 0));
    writeCheckpoint({ dir }, checkpoint("mystery-step", 9));

    const plan = planPendingWritesRecovery({ dir }, PIPELINE_ID, ["fetch-source", "draft-article"]);

    expect(plan.can_resume).toBe(false);
    expect(plan.duplicate_steps).toEqual(["fetch-source"]);
    expect(plan.unexpected_steps).toEqual(["mystery-step"]);
  });

  it("clearCheckpoints resets pending recovery state", () => {
    writeCheckpointOnce({ dir }, checkpoint("fetch-source", 0));
    clearCheckpoints({ dir }, PIPELINE_ID);

    const plan = planPendingWritesRecovery({ dir }, PIPELINE_ID, ["fetch-source"]);
    expect(plan.skipped_steps).toEqual([]);
    expect(plan.pending_steps).toEqual(["fetch-source"]);
  });
});
