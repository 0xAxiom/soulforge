import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildRecallContext, renderRecallContext, SqliteRecallStore } from "../src/index.js";

const dir = mkdtempSync(join(tmpdir(), "soulforge-recall-context-"));
const store = new SqliteRecallStore(join(dir, "recall.sqlite"));

try {
  store.add({
    id: "decision-memory",
    text: "Use SQLite-backed recall for durable agent memory; keep prompt blocks provenance-carrying.",
    importance: 0.9
  });
  store.add({
    id: "operator-preference",
    text: "Operator prefers concise build reports with verification receipts.",
    importance: 0.7
  });

  const matches = store.query("SQLite durable memory provenance receipts", { limit: 5 });
  const receipt = buildRecallContext(matches, {
    maxChars: 320,
    minScore: 0,
    heading: "Memory retrieved for this turn"
  });

  console.log(JSON.stringify({ ok: receipt.ok, included: receipt.included_memories.length, issues: receipt.issues }, null, 2));
  console.log(renderRecallContext(receipt));
} finally {
  store.close();
  rmSync(dir, { recursive: true, force: true });
}
