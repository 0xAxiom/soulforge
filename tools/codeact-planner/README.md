# tools/codeact-planner

Compiles a deterministic multi-tool workflow into a single replayable CodeAct-style TypeScript program string.

The primitive is for cases where a model would otherwise spend multiple turns doing an obvious sequence: call tool A, observe, call tool B, observe, call tool C. If the dependencies are known up front, `compileCodeActProgram()` validates the graph and emits one executable `runCodeAct()` program plus a stable SHA-256 hash and declared receipts.

This implements the CodeAct lesson from `research/2026-05-24-semantic-kernel-maf.md`: collapse deterministic dependent tool sequences into generated code, but keep the SoulForge boundary provider-agnostic and replayable.

## API

```ts
import { compileCodeActProgram, formatCodeActProgram } from "./src/index.js";

const program = compileCodeActProgram({
  id: "wallet_digest_codeact",
  description: "Fetch, summarize, and stage a report.",
  tools: [
    { name: "profile_wallet", description: "Read wallet activity", sideEffect: "read" },
    { name: "stage_report", description: "Stage report", sideEffect: "publish" },
  ],
  steps: [
    {
      id: "profile",
      tool: "profile_wallet",
      goal: "Read wallet activity",
      input: { address: "0x...", network: "base" },
      writes: ["profile"],
    },
    {
      id: "report",
      tool: "stage_report",
      goal: "Stage the report without publishing",
      reads: ["profile"],
      input: { destination: "telegram", dry_run: true },
      writes: ["report_receipt"],
    },
  ],
});

console.log(formatCodeActProgram(program));
console.log(program.script);
```

## Validation behavior

The compiler fails closed when:

- the plan id is empty
- no steps are declared
- step ids are duplicated
- a step references an unknown tool
- a step has no goal
- a step writes no state key
- a step reads a key before any earlier step writes it
- a `write`, `spend`, or `publish` tool is invoked without `dry_run: true` unless the caller disables that guard

The generated script records one receipt per step and writes step results into named state keys. The compiler does not execute the script or call tools; execution stays with the host agent/runtime.

## Run

```bash
npx tsx tools/codeact-planner/examples/demo.ts
npm run test -- tools/codeact-planner
```
