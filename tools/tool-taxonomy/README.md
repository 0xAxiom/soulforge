# tools/tool-taxonomy

Deterministic domain bucketing for agent tool libraries.

This module implements the **domain-bucketed tool taxonomy** lesson from `research/2026-05-27-coinbase-agentkit.md`: once a tool library grows, agents need compact buckets such as finance, social, data, infrastructure, memory, and safety before every tool is dumped into context.

It is pure TypeScript. No AgentKit dependency, no API calls, no hidden runtime.

## What it does

`buildToolTaxonomy()` accepts lightweight tool descriptors and returns:

- a stable domain for each tool
- a side-effect class (`read`, `write`, `economic`, `publish`, `admin`, `unknown`)
- context labels such as `finance:economic:bankr-swap`
- buckets with economic/write counts
- readiness issues before exposing tools to a model

Economic tools fail closed when they omit network scope unless `requireNetworkForEconomic: false` is explicitly set.

## Usage

```ts
import { buildToolTaxonomy, formatToolTaxonomy } from "./src/index.js";

const report = buildToolTaxonomy([
  {
    name: "bankr-swap",
    description: "Swap tokens on Base with x402 receipts",
    tags: ["defi", "payment"],
    networks: ["base"],
    inputSchema: { type: "object" },
    outputSchema: { type: "object" },
  },
], { requireSchemas: true });

console.log(report.ready_for_context);
console.log(formatToolTaxonomy(report));
```

Run the demo:

```bash
npx tsx tools/tool-taxonomy/examples/demo.ts
```

Run tests:

```bash
npx vitest run tools/tool-taxonomy/src/index.test.ts
```

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `classifyTool` | one descriptor | classified tool + issues | none | deterministic |
| `buildToolTaxonomy` | descriptor list + options | buckets, classifications, readiness | none | deterministic |
| `formatToolTaxonomy` | report | compact text | none | deterministic |

## Descriptor shape

```ts
interface TaxonomyToolDescriptor {
  name: string;
  description?: string;
  tags?: string[];
  networks?: string[];
  pricing?: { currency?: string; amount?: number | string } | null;
  inputSchema?: Record<string, unknown> | null;
  outputSchema?: Record<string, unknown> | null;
  sideEffects?: ("read" | "write" | "economic" | "publish" | "admin" | "unknown")[];
}
```

Use explicit `sideEffects` when keyword inference would be misleading. For example, a registry scanner may mention `endpoint` and `registry`, but remain read-only.

## Research source

`research/2026-05-27-coinbase-agentkit.md` — § "Domain-bucketed tool taxonomy": a tool library needs domain buckets once it grows beyond a few narrow adapters. SoulForge keeps the taxonomy as a side-effect-free primitive instead of copying AgentKit's provider stack.
