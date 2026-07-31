import { describe, expect, it } from "vitest";
import { parseSoulMemoryBlocks, renderMemoryBlockPrompt, validateMemoryBlockSnapshot } from "./memory-blocks.js";

const soul = `---
name: memory-agent
memory_blocks:
  - label: user_context
    description: durable facts about the current user
    char_limit: 80
    tier: core
    required: true
  - label: task_scratch
    description: active task notes
    char_limit: 40
    tier: session
    required: false
---

# Agent
`;

describe("memory blocks", () => {
  it("parses soul memory block frontmatter into a deterministic contract", () => {
    const report = parseSoulMemoryBlocks(soul);

    expect(report.ok).toBe(true);
    expect(report.contract?.blocks).toEqual([
      {
        label: "user_context",
        description: "durable facts about the current user",
        char_limit: 80,
        tier: "core",
        required: true
      },
      {
        label: "task_scratch",
        description: "active task notes",
        char_limit: 40,
        tier: "session",
        required: false
      }
    ]);
  });

  it("fails closed on missing required blocks, over-limit values, and unknown strict keys", () => {
    const contract = parseSoulMemoryBlocks(soul).contract;
    expect(contract).not.toBeNull();
    if (contract === null) throw new Error("expected contract");

    const report = validateMemoryBlockSnapshot(
      contract,
      {
        user_context: "",
        task_scratch: "x".repeat(41),
        undeclared: "not prompt-safe"
      },
      { allowUnknownBlocks: false }
    );

    expect(report.ok).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual([
      "missing_required_block",
      "block_over_limit",
      "unknown_block"
    ]);
  });

  it("renders prompt blocks only after validation", () => {
    const contract = parseSoulMemoryBlocks(soul).contract;
    expect(contract).not.toBeNull();
    if (contract === null) throw new Error("expected contract");

    const prompt = renderMemoryBlockPrompt(contract, {
      user_context: "Prefers receipts over plans.",
      task_scratch: ""
    });

    expect(prompt).toContain('<memory_block label="user_context" tier="core" char_limit="80">');
    expect(prompt).toContain("Prefers receipts over plans.");
    expect(prompt).not.toContain("task_scratch");
    expect(() => renderMemoryBlockPrompt(contract, { user_context: "x".repeat(81) })).toThrow(/block_over_limit/);
  });

  it("reports malformed declarations with named issue codes", () => {
    const report = parseSoulMemoryBlocks(`---
memory_blocks:
  - label: Bad Label
    description: invalid label
    char_limit: 10
  - label: valid_block
    description: ""
    char_limit: 0
    tier: hot
  - label: duplicate
    description: first
    char_limit: 10
  - label: duplicate
    description: second
    char_limit: 10
---`);

    expect(report.ok).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("invalid_label");
    expect(report.issues.map((issue) => issue.code)).toContain("missing_description");
    expect(report.issues.map((issue) => issue.code)).toContain("invalid_char_limit");
    expect(report.issues.map((issue) => issue.code)).toContain("invalid_tier");
    expect(report.issues.map((issue) => issue.code)).toContain("duplicate_label");
  });
});
