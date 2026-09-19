import { auditCompactionBoundaries, formatCompactionBoundaries } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-resume-1",
    session_id: "session-alpha",
    kind: "generation",
    name: "context.compaction",
    ok: true,
    at: "2026-08-10T12:00:00.000Z",
    attributes: {
      compaction_id: "cmp-alpha-1",
      prompt_tokens_before: 118_000,
      prompt_tokens_after: 9_400
    }
  },
  {
    trace_id: "trace-resume-1",
    session_id: "session-alpha",
    kind: "receipt",
    name: "memory.checkpoint",
    ok: true,
    at: "2026-08-10T12:00:04.000Z",
    attributes: {
      checkpoint_for_compaction_id: "cmp-alpha-1",
      checkpoint_path: ".soulforge/checkpoints/session-alpha.json"
    }
  },
  {
    trace_id: "trace-resume-1",
    session_id: "session-alpha",
    kind: "generation",
    name: "context.compaction",
    ok: true,
    at: "2026-08-10T12:05:00.000Z",
    attributes: {
      compaction_id: "cmp-alpha-2"
    }
  }
];

const report = auditCompactionBoundaries(events, { maxCheckpointDelayMs: 10_000 });
console.log(formatCompactionBoundaries(report, "demo"));
