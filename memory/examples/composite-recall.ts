import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HashEmbeddingBackend, SqliteRecallStore } from "../src/index.js";

const dir = mkdtempSync(join(tmpdir(), "soulforge-composite-recall-"));
const dbPath = join(dir, "recall.sqlite");

try {
  const recall = new SqliteRecallStore(dbPath, new HashEmbeddingBackend(256));

  recall.add({
    id: "payment-policy",
    text: "The agent charges one cent in USDC through x402 on Base.",
    importance: 0.6,
    metadata: { kind: "policy" }
  });

  recall.add({
    id: "critical-incident",
    text: "Operator escalated registry outage remediation as critical.",
    importance: 1,
    metadata: { kind: "incident" }
  });

  const semanticFirst = recall.query("How much does x402 cost?", { limit: 2 });
  const importanceFirst = recall.query("How much does x402 cost?", {
    limit: 2,
    weights: { semantic: 0.1, recency: 0, importance: 0.9 }
  });

  console.log("semantic-first", semanticFirst.map((result) => ({
    id: result.id,
    score: Number(result.score.toFixed(3)),
    components: result.score_components
  })));
  console.log("importance-first", importanceFirst.map((result) => ({
    id: result.id,
    score: Number(result.score.toFixed(3)),
    weights: result.score_weights
  })));

  recall.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
