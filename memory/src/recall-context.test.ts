import { describe, expect, it } from "vitest";
import { buildRecallContext, renderRecallContext } from "./recall-context.js";
import type { RecallResult } from "./recall.js";
import { createProvenance } from "./types.js";

const weights = { semantic: 0.6, recency: 0.3, importance: 0.1 } as const;

describe("recall context", () => {
  it("renders scored recall results as a provenance-carrying prompt block", () => {
    const receipt = buildRecallContext(
      [
        result("lower", "decisions", "Use JSONL receipts for economic actions.", 0.42, 0.7),
        result("best", "decisions", "Use SQLite for local-first memory persistence.", 0.91, 0.8)
      ],
      { maxChars: 200, minScore: 0.4, heading: "Operator memory" }
    );

    expect(receipt.ok).toBe(true);
    expect(receipt.included_memories.map((memory) => memory.id)).toEqual(["best", "lower"]);
    expect(receipt.rendered_char_count).toBeGreaterThan(0);

    const rendered = renderRecallContext(receipt);
    expect(rendered).toContain("## Operator memory");
    expect(rendered).toContain("### decisions:best");
    expect(rendered).toContain("score=0.9100");
  });

  it("dedupes, score-gates, and reports budget skips deterministically", () => {
    const receipt = buildRecallContext(
      [
        result("keep", "prefs", "Prefers short receipts.", 0.8, 0.5),
        result("keep", "prefs", "Duplicate should not render.", 0.7, 0.5),
        result("weak", "prefs", "Weak match.", 0.1, 0.5),
        result("large", "prefs", "x".repeat(80), 0.6, 0.5)
      ],
      { maxChars: 40, minScore: 0.5 }
    );

    expect(receipt.included_memories.map((memory) => memory.id)).toEqual(["keep"]);
    expect(receipt.skipped_memories.map((memory) => memory.reason)).toEqual([
      "duplicate_memory",
      "memory_over_budget",
      "below_min_score"
    ]);
    expect(receipt.issues.map((issue) => issue.code)).toEqual([
      "duplicate_memory",
      "memory_over_budget",
      "below_min_score"
    ]);
  });

  it("fails closed on invalid options", () => {
    expect(buildRecallContext([], { maxChars: 0 }).issues[0]?.code).toBe("invalid_max_chars");
    expect(buildRecallContext([], { minScore: 2 }).issues[0]?.code).toBe("invalid_min_score");
  });
});

function result(id: string, namespace: string, text: string, score: number, importance: number): RecallResult {
  return {
    id,
    namespace,
    text,
    metadata: {},
    score,
    importance,
    score_components: { semantic: score, recency: 0.5, importance },
    score_weights: weights,
    provenance: createProvenance(new Date("2026-01-01T00:00:00.000Z"), { embedding_version: "test" })
  };
}
