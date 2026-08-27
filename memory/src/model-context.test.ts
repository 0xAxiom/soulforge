import { describe, expect, it } from "vitest";
import { compileModelContext, renderModelContext, type AppMemoryMessage } from "./model-context.js";

const messages: readonly AppMemoryMessage[] = [
  { id: "m1", role: "system", content: "You are a careful agent.", importance: 0.8 },
  { id: "m2", role: "user", content: "Research long horizon memory patterns.", importance: 0.6 },
  { id: "m3", role: "assistant", content: "I found UIMessage and ModelMessage separation.", importance: 0.7 },
  { id: "m4", role: "tool", content: "Very large retrieval blob that should not crowd the prompt.", importance: 0.1 },
  { id: "m5", role: "user", content: "Now answer from the compressed context.", importance: 0.5 }
];

describe("compileModelContext", () => {
  it("preserves recent messages and prioritized pinned memory inside a character budget", () => {
    const receipt = compileModelContext(
      [
        { id: "old-low", role: "assistant", content: "low value older content", importance: 0.1 },
        { id: "old-pin", role: "system", content: "critical policy", pinned: true, importance: 0.2 },
        { id: "recent-user", role: "user", content: "latest question", importance: 0.3 },
        { id: "recent-assistant", role: "assistant", content: "latest answer", importance: 0.3 }
      ],
      { maxChars: 60, preserveRecentCount: 2 }
    );

    expect(receipt.included_message_ids).toEqual(["old-pin", "recent-user", "recent-assistant"]);
    expect(receipt.skipped_messages.map((message) => message.id)).toContain("old-low");
    expect(receipt.model_char_count).toBeLessThanOrEqual(60);
    expect(receipt.compression_ratio).toBeLessThan(1);
  });

  it("fails closed for invalid app messages without leaking them to the model context", () => {
    const receipt = compileModelContext([
      { id: "", role: "user", content: "missing id" },
      { id: "bad-role", role: "developer" as AppMemoryMessage["role"], content: "bad role" },
      { id: "bad-importance", role: "assistant", content: "bad salience", importance: 2 },
      { id: "valid", role: "user", content: "safe content" }
    ]);

    expect(receipt.ok).toBe(false);
    expect(receipt.messages).toHaveLength(1);
    expect(receipt.included_message_ids).toEqual(["valid"]);
    expect(receipt.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["empty_message_id", "invalid_role", "invalid_importance"])
    );
  });

  it("returns an invalid receipt when maxChars is malformed", () => {
    const receipt = compileModelContext(messages, { maxChars: 0 });

    expect(receipt.ok).toBe(false);
    expect(receipt.messages).toEqual([]);
    expect(receipt.issues[0]?.code).toBe("invalid_max_chars");
  });

  it("renders deterministic prompt sections from compiled context", () => {
    const receipt = compileModelContext(messages, { maxChars: 120, preserveRecentCount: 2, systemPrefix: "Stable soul policy." });
    const rendered = renderModelContext(receipt.messages);

    expect(rendered).toContain("## system (system-prefix)");
    expect(rendered).toContain("Stable soul policy.");
    expect(rendered).toContain("## user (m5)");
  });
});
