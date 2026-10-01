import { buildSessionResumeContext, renderSessionResumeContext } from "../src/session-resume-context.js";
import type { SessionRecord } from "../src/session-store.js";

const root: SessionRecord = {
  sessionId: "research-root",
  parentSessionId: null,
  rootSessionId: "research-root",
  lineageDepth: 0,
  transcript: [
    { role: "user", content: "Find payment-boundary risks in this agent." },
    { role: "assistant", content: "I found missing idempotency and missing telemetry before payment execution." }
  ],
  state: { stage: "research", findings: 2 },
  tags: ["research", "x402"],
  metadata: { soul: "payment-auditor", model: "sonnet" },
  savedAt: "2026-01-01T00:00:00.000Z",
  expiresAt: null,
  turnCount: 2
};

const compressed: SessionRecord = {
  sessionId: "research-root-compressed",
  parentSessionId: "research-root",
  rootSessionId: "research-root",
  lineageDepth: 1,
  transcript: [
    { role: "system", content: "Compressed handoff: continue at patch-writing. Keep payment checks before side effects." },
    { role: "assistant", content: "Next: add eval for payment receipt ordering." }
  ],
  state: { stage: "patch", open_task: "add eval" },
  tags: ["research", "x402"],
  metadata: { compaction: "manual" },
  savedAt: "2026-01-01T00:10:00.000Z",
  expiresAt: null,
  turnCount: 2
};

const receipt = buildSessionResumeContext([root, compressed], { maxChars: 1200 });
console.log(JSON.stringify({ ok: receipt.ok, lineage: receipt.lineage_session_ids, skipped: receipt.skipped_items.length }, null, 2));
console.log(renderSessionResumeContext(receipt));
