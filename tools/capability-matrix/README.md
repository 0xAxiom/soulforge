# tools/capability-matrix

Network-aware capability matrix for agent tool sets.

This module implements the **capability scoping** lesson from `research/2026-05-27-coinbase-agentkit.md`: tools should declare their network availability and side-effect class before they are handed to a model or endpoint dispatcher. SoulForge keeps that as a pure TypeScript primitive rather than copying AgentKit's wallet/provider runtime.

## What it does

`buildCapabilityMatrix()` accepts lightweight tool descriptors and returns:

- normalized network rows such as `base` and `base-sepolia`
- per-network read/write/economic counts
- per-tool context labels such as `base:economic+write:x402-charge`
- dispatch readiness issues for missing schemas, missing network scope, unsupported target networks, and economic tools without an explicit wallet boundary

Economic tools fail closed unless they declare `requiresWallet: true`.

## Usage

```ts
import { buildCapabilityMatrix, formatCapabilityMatrix } from "./src/index.js";

const report = buildCapabilityMatrix([
  {
    name: "x402-charge",
    networks: ["base"],
    sideEffects: ["economic", "write"],
    requiresWallet: true,
    inputSchema: { type: "object" },
    outputSchema: { type: "object" },
  },
], { targetNetwork: "base", requireSchemas: true });

console.log(report.ready_for_dispatch);
console.log(formatCapabilityMatrix(report));
```

Run the demo:

```bash
npx tsx tools/capability-matrix/examples/demo.ts
```

Run tests:

```bash
npx vitest run tools/capability-matrix/src/index.test.ts
```

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `buildCapabilityMatrix` | descriptor list + target network/options | rows, entries, readiness issues | none | deterministic |
| `formatCapabilityMatrix` | matrix report | compact planner briefing | none | deterministic |

## Research source

`research/2026-05-27-coinbase-agentkit.md` — § "Capability scoping": AgentKit filters actions by `supportsNetwork(networkId)`. SoulForge mirrors the safety property as a pre-dispatch matrix so agents do not see tools that cannot run on the current chain.
