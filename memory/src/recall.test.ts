import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { HashEmbeddingBackend, RECALL_WEIGHTS, SqliteRecallStore, recencyDecay } from "./recall.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("SqliteRecallStore", () => {
  it("returns semantically similar memories using the selected local embedding backend", () => {
    const recall = new SqliteRecallStore(makeDbPath(), new HashEmbeddingBackend(256));
    recall.add({
      id: "pricing",
      text: "The agent charges one cent in USDC through x402 on Base.",
      metadata: { kind: "decision" }
    });
    recall.add({
      id: "styling",
      text: "The page uses compact dark styling for the human-readable landing view.",
      metadata: { kind: "note" }
    });

    const results = recall.query("How much does the x402 Base payment cost?", { limit: 1 });

    expect(results[0]?.id).toBe("pricing");
    expect(results[0]?.score).toBeGreaterThan(0);
    expect(results[0]?.provenance.embedding_version).toBe("local-hash-v1");
    recall.close();
  });

  it("stores and returns importance on add", () => {
    const recall = new SqliteRecallStore(makeDbPath(), new HashEmbeddingBackend(64));
    const result = recall.add({ id: "high-pri", text: "critical decision", importance: 0.9 });
    expect(result.importance).toBe(0.9);

    const low = recall.add({ id: "low-pri", text: "low priority note", importance: 0.1 });
    expect(low.importance).toBe(0.1);
    recall.close();
  });

  it("defaults importance to 0.5 when not specified", () => {
    const recall = new SqliteRecallStore(makeDbPath(), new HashEmbeddingBackend(64));
    const result = recall.add({ id: "default", text: "some memory" });
    expect(result.importance).toBe(0.5);
    recall.close();
  });

  it("clamps importance outside 0–1 range", () => {
    const recall = new SqliteRecallStore(makeDbPath(), new HashEmbeddingBackend(64));
    const over = recall.add({ id: "over", text: "text", importance: 1.5 });
    expect(over.importance).toBe(1);
    const under = recall.add({ id: "under", text: "text2", importance: -0.2 });
    expect(under.importance).toBe(0);
    recall.close();
  });

  it("surfaces high-importance memory over semantically weaker match when recency is equal", () => {
    // Two documents with the same age. One matches the query semantically; one has high importance.
    // The semantic winner should still win (weight 0.6 vs 0.1 for importance) — this test verifies
    // importance doesn't override relevance, while the next test shows it can break ties.
    const recall = new SqliteRecallStore(makeDbPath(), new HashEmbeddingBackend(256));
    recall.add({ id: "relevant", text: "x402 payment cost USDC agent Base", importance: 0.5 });
    recall.add({ id: "irrelevant-but-important", text: "color palette design tokens", importance: 1.0 });

    const [top] = recall.query("How much does x402 payment cost?", { limit: 1 });
    expect(top?.id).toBe("relevant");
    recall.close();
  });

  it("uses composite score that includes importance in the result", () => {
    const recall = new SqliteRecallStore(makeDbPath(), new HashEmbeddingBackend(64));
    recall.add({ id: "doc", text: "some text", importance: 0.8 });

    const [result] = recall.query("some text", { limit: 1 });
    expect(result).toBeDefined();
    if (result === undefined) throw new Error("expected recall result");
    expect(result.importance).toBe(0.8);
    expect(result.score_components.importance).toBe(0.8);
    expect(result.score_components.recency).toBeGreaterThan(0.99);
    expect(result.score_weights.semantic).toBeCloseTo(RECALL_WEIGHTS.semantic, 10);
    expect(result.score_weights.recency).toBeCloseTo(RECALL_WEIGHTS.recency, 10);
    expect(result.score_weights.importance).toBeCloseTo(RECALL_WEIGHTS.importance, 10);
    // Score must reflect importance contribution (not just cosine similarity of 1.0)
    // At minimum: RECALL_WEIGHTS.importance * 0.8 should be present
    expect(result.score).toBeGreaterThanOrEqual(RECALL_WEIGHTS.importance * 0.8);
    recall.close();
  });

  it("normalizes custom recall weights and can favor importance over semantic similarity", () => {
    const recall = new SqliteRecallStore(makeDbPath(), new HashEmbeddingBackend(256));
    recall.add({ id: "semantic", text: "x402 payment cost Base USDC", importance: 0.1 });
    recall.add({ id: "important", text: "design palette typography", importance: 1 });

    const [top] = recall.query("x402 payment cost", {
      limit: 1,
      weights: { semantic: 0.1, recency: 0, importance: 0.9 }
    });

    expect(top?.id).toBe("important");
    expect(top?.score_weights).toEqual({ semantic: 0.1, recency: 0, importance: 0.9 });
    recall.close();
  });

  it("uses configurable recency half-life in composite ranking", () => {
    let now = new Date("2026-06-01T00:00:00Z");
    const clock = { now: () => now };
    const recall = new SqliteRecallStore(makeDbPath(), new HashEmbeddingBackend(256), clock);
    recall.add({ id: "old", text: "x402 payment cost Base USDC", importance: 0.5 });
    now = new Date("2026-06-15T00:00:00Z");
    recall.add({ id: "new", text: "x402 payment cost Base USDC", importance: 0.5 });

    const [top] = recall.query("x402 payment cost", {
      limit: 1,
      weights: { semantic: 0, recency: 1, importance: 0 },
      halfLifeDays: 3
    });

    expect(top?.id).toBe("new");
    expect(top?.score_components.recency).toBe(1);
    recall.close();
  });

  it("rejects invalid custom recall weights", () => {
    const recall = new SqliteRecallStore(makeDbPath(), new HashEmbeddingBackend(64));
    recall.add({ id: "doc", text: "some text" });

    expect(() => recall.query("some text", { weights: { semantic: 0, recency: 0, importance: 0 } })).toThrow(
      /at least one positive/
    );
    expect(() => recall.query("some text", { weights: { semantic: -1 } })).toThrow(/semantic/);
    recall.close();
  });
});

describe("recencyDecay", () => {
  it("returns 1.0 for a brand-new memory", () => {
    const now = new Date("2026-06-06T12:00:00Z");
    expect(recencyDecay(now, now)).toBe(1);
  });

  it("returns 0.5 at the half-life boundary", () => {
    const now = new Date("2026-06-06T12:00:00Z");
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    expect(recencyDecay(sevenDaysAgo, now, 7)).toBeCloseTo(0.5, 5);
  });

  it("returns a value close to 0 for very old memories", () => {
    const now = new Date("2026-06-06T12:00:00Z");
    const yearAgo = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
    expect(recencyDecay(yearAgo, now)).toBeLessThan(0.01);
  });

  it("returns a value between 0 and 1 for intermediate ages", () => {
    const now = new Date("2026-06-06T12:00:00Z");
    const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
    const val = recencyDecay(threeDaysAgo, now);
    expect(val).toBeGreaterThan(0);
    expect(val).toBeLessThan(1);
  });
});

describe("RECALL_WEIGHTS", () => {
  it("sums to 1", () => {
    const sum = RECALL_WEIGHTS.semantic + RECALL_WEIGHTS.recency + RECALL_WEIGHTS.importance;
    expect(sum).toBeCloseTo(1, 10);
  });
});

function makeDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "soulforge-recall-"));
  tempDirs.push(dir);
  return join(dir, "recall.sqlite");
}
