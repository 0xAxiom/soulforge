import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reconstructHandoff, writeCheckpoint, type StepCheckpoint } from "./src/index.js";

function checkpoint(pipeline_id: string, step_name: string, step_index: number, output_event_type: string, output_payload: unknown): StepCheckpoint {
  return { pipeline_id, step_name, step_index, output_event_type, output_payload, completed_at: new Date().toISOString(), wall_time_ms: 1 };
}

describe("reconstructHandoff", () => {
  it("rebuilds named state from ordered outputs and ignores the snapshot cache", () => {
    const dir = mkdtempSync(join(tmpdir(), "soulforge-handoff-"));
    try {
      writeCheckpoint({ dir }, { ...checkpoint("run", "fetch", 0, "raw_content", { text: "source" }), full_handoff_snapshot: { stale: true } });
      writeCheckpoint({ dir }, checkpoint("run", "extract", 1, "notes", ["typed handoff"]));
      const result = reconstructHandoff({ dir }, "run");
      expect(result.valid).toBe(true);
      expect(result.state).toEqual({ raw_content: { text: "source" }, notes: ["typed handoff"] });
      expect(result.checkpoint_count).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports duplicate event keys instead of hiding the ambiguity", () => {
    const dir = mkdtempSync(join(tmpdir(), "soulforge-handoff-"));
    try {
      writeCheckpoint({ dir }, checkpoint("run", "first", 0, "draft", "old"));
      writeCheckpoint({ dir }, checkpoint("run", "second", 1, "draft", "new"));
      const result = reconstructHandoff({ dir }, "run");
      expect(result.valid).toBe(false);
      expect(result.issues).toContain("DUPLICATE_OUTPUT_EVENT_TYPE:draft");
      expect(result.state.draft).toBe("new");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
