import { parseSoulMemoryBlocks, renderMemoryBlockPrompt, validateMemoryBlockSnapshot } from "../src/index.js";

const soul = `---
name: context-aware-agent
memory_blocks:
  - label: user_context
    description: stable user preferences and constraints
    char_limit: 120
    tier: core
    required: true
  - label: session_notes
    description: active run state that can be dropped after the session
    char_limit: 160
    tier: session
    required: false
---

# Agent
Use declared memory blocks only after validation.
`;

const parsed = parseSoulMemoryBlocks(soul);
if (parsed.contract === null) {
  throw new Error(`memory block contract failed: ${parsed.issues.map((issue) => issue.code).join(",")}`);
}

const snapshot = {
  user_context: "Melted prefers shipped artifacts with verification receipts.",
  session_notes: "Build fire: add executable memory block validation."
};

const validation = validateMemoryBlockSnapshot(parsed.contract, snapshot, { allowUnknownBlocks: false });
console.log(JSON.stringify(validation, null, 2));
console.log(renderMemoryBlockPrompt(parsed.contract, snapshot));
