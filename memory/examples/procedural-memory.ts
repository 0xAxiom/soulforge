import { parseProceduralMemoryDocument, renderProceduralMemoryPrompt } from "../src/index.js";

const skillMarkdown = `# Wallet Profiler Debugging

## Problem
Wallet analysis bugs usually come from mixing raw chain facts with agent-facing summaries.

## Steps
1. Normalize addresses before grouping transactions.
2. Preserve raw balances in receipts.
3. Render a separate agent digest after validation.

## Pitfalls
- Do not hide malformed upstream events.
- Do not call live RPC in deterministic tests.

## Verification
- npx vitest run tools/wallet-profiler/src/index.test.ts
- npx tsx tools/wallet-profiler/examples/demo.ts
`;

const report = parseProceduralMemoryDocument(skillMarkdown, {
  sourceUri: "skills/wallet-profiler-debugging/SKILL.md",
  tags: ["wallet", "debugging", "procedure"]
});

if (!report.ok || report.document === undefined) {
  console.error(JSON.stringify(report.issues, null, 2));
  process.exit(1);
}

console.log(JSON.stringify(report.document, null, 2));
console.log("\n--- prompt block ---\n");
console.log(renderProceduralMemoryPrompt(report.document));
