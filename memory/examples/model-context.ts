import { compileModelContext, renderModelContext, type AppMemoryMessage } from "../src/index.js";

const appMessages: readonly AppMemoryMessage[] = [
  {
    id: "system-1",
    role: "system",
    content: "You are a Base-native research agent. Never claim live execution without receipts.",
    pinned: true,
    importance: 1
  },
  {
    id: "tool-blob-1",
    role: "tool",
    content:
      "Retrieved page dump: " +
      "SoulForge separates application memory from prompt context. ".repeat(20),
    importance: 0.15,
    metadata: { uri: "research/2026-05-25-vercel-ai-sdk.md" }
  },
  {
    id: "assistant-1",
    role: "assistant",
    content: "I found the UIMessage / ModelMessage split and will compile only the useful context.",
    importance: 0.7
  },
  {
    id: "user-2",
    role: "user",
    content: "Draft the answer from the compressed context and cite what was skipped.",
    importance: 0.6
  }
];

const receipt = compileModelContext(appMessages, {
  maxChars: 340,
  preserveRecentCount: 2,
  systemPrefix: "Runtime constraint: keep public claims receipt-backed."
});

console.log(JSON.stringify(receipt, null, 2));
console.log("\n--- rendered model context ---\n");
console.log(renderModelContext(receipt.messages));
