import { describe, expect, it } from "vitest";
import { scoreContextBudget } from "./context-budget.js";

describe("scoreContextBudget", () => {
  it("passes bounded context traces with compression receipts", () => {
    const report = scoreContextBudget([
      { type: "context_budget", context_tokens: 320, max_context_tokens: 1000, context_chars: 900, max_context_chars: 4000 },
      { type: "context_compress", context_tokens: 280, max_context_tokens: 1000, compressed: true, receipt_id: "ctx-1" },
      { type: "model_step", usage: { total_tokens: 450 } }
    ]);

    expect(report.passed).toBe(true);
    expect(report.context_event_count).toBe(2);
    expect(report.compressed_event_count).toBe(1);
    expect(report.max_observed_tokens).toBe(320);
    expect(report.issues).toHaveLength(0);
  });

  it("fails when observed tokens exceed the configured budget", () => {
    const report = scoreContextBudget([
      { type: "model_context", context_tokens: 1201, max_context_tokens: 1000 }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("context_token_overrun");
  });

  it("fails when serialized context exceeds the character budget", () => {
    const report = scoreContextBudget([
      { event: "prompt_render", messages: [{ role: "user", content: "x".repeat(80) }], max_context_chars: 40 }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("context_char_overrun");
  });

  it("requires compression receipts by default", () => {
    const report = scoreContextBudget([
      { type: "context_compress", context_tokens: 100, max_context_tokens: 1000, compressed: true }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("compression_without_receipt");
  });

  it("accepts caller-supplied limits and JSONL traces", () => {
    const jsonl = [
      JSON.stringify({ type: "memory_context", prompt_tokens: 40, prompt: "safe bounded context" }),
      "not-json"
    ].join("\n");

    const report = scoreContextBudget(jsonl, { maxContextTokens: 100, maxContextChars: 200, minScore: 0.5 });

    expect(report.context_event_count).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
  });
});
