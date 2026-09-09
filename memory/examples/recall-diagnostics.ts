import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { diagnoseRecallResults, HashEmbeddingBackend, SqliteRecallStore } from "../src/index.js";

const dir = mkdtempSync(join(tmpdir(), "soulforge-recall-diagnostics-"));
const recall = new SqliteRecallStore(join(dir, "recall.sqlite"), new HashEmbeddingBackend(256));

try {
  recall.add({
    id: "x402-pricing",
    text: "The endpoint charges one cent in USDC through x402 on Base.",
    importance: 0.8,
    metadata: { kind: "decision" }
  });
  recall.add({
    id: "fresh-style-note",
    text: "Use compact dark styling for human-readable landing pages.",
    importance: 0.9,
    metadata: { kind: "style" }
  });

  const query = "What did we decide about x402 payment pricing?";
  const results = recall.query(query, { limit: 2, weights: { semantic: 0.6, recency: 0.25, importance: 0.15 } });
  const report = diagnoseRecallResults(results, { query });
  console.log(JSON.stringify(report, null, 2));
} finally {
  recall.close();
  rmSync(dir, { recursive: true, force: true });
}
