import { describe, expect, it } from "vitest";

import { auditCompactionBoundaries, formatCompactionBoundaries } from "./compaction-boundary.js";
import type { ObservationEvent } from "./types.js";

const base = {
  trace_id: "trace-1",
  session_id: "session-1",
  kind: "generation",
  name: "context.compaction",
  ok: true,
  at: "2026-08-10T12:00:00.000Z"
} satisfies Partial<ObservationEvent>;

describe("compaction boundary audit", () => {
  it("pairs compaction telemetry with checkpoint receipts", () => {
    const events: ObservationEvent[] = [
      {
        ...base,
        attributes: { compaction_id: "cmp-1", prompt_tokens_before: 120_000, prompt_tokens_after: 8_000 }
      },
      {
        ...base,
        kind: "receipt",
        name: "memory.checkpoint",
        at: "2026-08-10T12:00:03.000Z",
        attributes: { checkpoint_for_compaction_id: "cmp-1", checkpoint_path: ".soulforge/checkpoints/session-1.json" }
      }
    ];

    const report = auditCompactionBoundaries(events);

    expect(report.status).toBe("ok");
    expect(report.compaction_count).toBe(1);
    expect(report.checkpoint_count).toBe(1);
    expect(report.paired_count).toBe(1);
    expect(report.pairs[0]).toMatchObject({ compaction_id: "cmp-1", checkpoint_delay_ms: 3_000 });
  });

  it("fails closed when compaction has no later checkpoint", () => {
    const report = auditCompactionBoundaries([
      {
        ...base,
        attributes: { compaction_id: "cmp-missing" }
      }
    ]);

    expect(report.status).toBe("fail");
    expect(report.issues[0]).toMatchObject({ code: "missing_checkpoint", severity: "error", compaction_id: "cmp-missing" });
  });

  it("warns on late checkpoint receipts", () => {
    const report = auditCompactionBoundaries([
      {
        ...base,
        attributes: { compaction_id: "cmp-late" }
      },
      {
        ...base,
        kind: "receipt",
        name: "memory.checkpoint",
        at: "2026-08-10T12:02:00.000Z",
        attributes: { checkpoint_for_compaction_id: "cmp-late" }
      }
    ], { maxCheckpointDelayMs: 30_000 });

    expect(report.status).toBe("warn");
    expect(report.paired_count).toBe(1);
    expect(report.issues[0]).toMatchObject({ code: "late_checkpoint", severity: "warn" });
  });

  it("reports malformed compaction telemetry without fabricating a pair", () => {
    const report = auditCompactionBoundaries([
      {
        ...base,
        attributes: { context_compaction: true }
      }
    ]);

    expect(report.status).toBe("fail");
    expect(report.paired_count).toBe(0);
    expect(report.issues.some((entry) => entry.code === "malformed_compaction")).toBe(true);
  });

  it("warns on orphan checkpoint receipts", () => {
    const report = auditCompactionBoundaries([
      {
        ...base,
        kind: "receipt",
        name: "memory.checkpoint",
        attributes: { checkpoint_for_compaction_id: "cmp-orphan" }
      }
    ]);

    expect(report.status).toBe("warn");
    expect(report.issues[0]).toMatchObject({ code: "orphan_checkpoint", severity: "warn" });
  });

  it("formats a concise operator summary", () => {
    const report = auditCompactionBoundaries([
      {
        ...base,
        attributes: { compaction_id: "cmp-1" }
      },
      {
        ...base,
        kind: "receipt",
        name: "memory.checkpoint",
        at: "2026-08-10T12:00:01.000Z",
        attributes: { checkpoint_for_compaction_id: "cmp-1" }
      }
    ]);

    const formatted = formatCompactionBoundaries(report, "demo");
    expect(formatted).toContain("SoulForge Compaction Boundaries — demo");
    expect(formatted).toContain("cmp-1");
  });

  it("validates audit knobs", () => {
    expect(() => auditCompactionBoundaries([], { maxCheckpointDelayMs: -1 })).toThrow("non-negative finite");
  });
});
