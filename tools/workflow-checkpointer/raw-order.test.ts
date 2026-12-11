import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateSequence, writeCheckpoint, type StepCheckpoint } from "./src/index.js";

function checkpoint(step_name: string, step_index: number): StepCheckpoint {
  return {
    pipeline_id: "run",
    step_name,
    step_index,
    output_event_type: `${step_name}.done`,
    output_payload: { step_name },
    completed_at: new Date().toISOString(),
    wall_time_ms: 1,
  };
}

describe("validateSequence persisted order", () => {
  it("reports checkpoints appended out of order even when sorted loading hides it", () => {
    const dir = mkdtempSync(join(tmpdir(), "soulforge-order-"));
    try {
      writeCheckpoint({ dir }, checkpoint("second", 1));
      writeCheckpoint({ dir }, checkpoint("first", 0));
      const result = validateSequence({ dir }, "run");
      expect(result.valid).toBe(false);
      expect(result.out_of_order).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
