import { describe, expect, it } from "vitest";
import { auditCheckpointLog, validateCheckpoint, type StepCheckpoint } from "./src/index.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const validCheckpoint: StepCheckpoint = {
  pipeline_id: "run-1",
  step_name: "extract",
  step_index: 0,
  output_event_type: "DocumentExtracted",
  output_payload: { text: "hello" },
  completed_at: "2026-12-21T15:00:00.000Z",
  wall_time_ms: 12,
};

describe("validateCheckpoint", () => {
  it("accepts a well-formed checkpoint", () => {
    expect(validateCheckpoint(validCheckpoint)).toEqual({ valid: true, issues: [] });
  });

  it("reports boundary violations before a checkpoint is written", () => {
    const result = validateCheckpoint({
      ...validCheckpoint,
      pipeline_id: "",
      step_index: 1.5,
      completed_at: "not-a-date",
      wall_time_ms: -1,
    });

    expect(result.valid).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toEqual([
      "EMPTY_PIPELINE_ID",
      "INVALID_STEP_INDEX",
      "INVALID_COMPLETED_AT",
      "INVALID_WALL_TIME",
    ]);
  });

  it("rejects missing event names", () => {
    const result = validateCheckpoint({ ...validCheckpoint, step_name: "", output_event_type: "" });
    expect(result.issues.map((issue) => issue.code)).toEqual([
      "EMPTY_STEP_NAME",
      "EMPTY_OUTPUT_EVENT_TYPE",
    ]);
  });
});

describe("auditCheckpointLog", () => {
  it("reports exact corrupt lines without trusting them", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soulforge-checkpoints-"));
    fs.writeFileSync(
      path.join(dir, "run-1.jsonl"),
      `${JSON.stringify(validCheckpoint)}\n{broken\n${JSON.stringify({ ...validCheckpoint, step_name: "" })}\n`
    );

    const audit = auditCheckpointLog({ dir }, "run-1");
    expect(audit.valid).toBe(false);
    expect(audit.line_count).toBe(3);
    expect(audit.checkpoints).toHaveLength(1);
    expect(audit.issues.map((issue) => [issue.line, issue.code])).toEqual([
      [2, "INVALID_JSON"],
      [3, "INVALID_CHECKPOINT"],
    ]);
  });
});
