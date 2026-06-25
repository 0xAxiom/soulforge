# tools/network-capability-filter

Network-scoped capability gating for soulforge agent tool pools. Prevents tools from being dispatched on networks they don't support.

Implements the **Capability Scoping** pattern from `research/2026-05-27-coinbase-agentkit.md`: AgentKit's `supportsNetwork(networkId)` filter shows that most "tool unavailable" errors are detectable at the capability layer, before any API call fires.

> The bankr README states: *"Callers should filter tool availability by network before exposing this module to an agent."* This module is that filter.

## Why

Without network filtering, an agent can be handed a tool that will silently fail or return a confusing error from the API layer. With filtering, unavailable tools never reach the agent's context — the pruning is logged and traceable.

| Problem | Without this | With this |
| --- | --- | --- |
| Calling `deployToken` on Sepolia | Bankr API error at runtime | Pruned before dispatch |
| Calling any tool on an unsupported chain | Silent no-op or opaque error | Clear pruning reason logged |
| Auditing what tools an agent was given | Implicit from logs | Explicit `FilterResult` with available/pruned sets |

## Soul frontmatter integration

Declare network scope on any tool descriptor:

```yaml
---
name: bankr-swap
description: Token swap on Base via Bankr
networks: [base, base-sepolia]
---
```

The filter reads `networks` and gates dispatch — no runtime logic in the tool itself.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `filterByNetwork` | tools[], network string | `FilterResult` | None | Deterministic — same inputs, same output |
| `CapabilityFilter.forNetwork` | network string | `FilterResult` | Optional obs event on pruning | Deterministic; obs event is append-only |
| `CapabilityFilter.availableFor` | network string | `T[]` | Optional obs event on pruning | Same as forNetwork |
| `CapabilityFilter.validate` | — | `ValidationReport` | None | Deterministic |

## API

```typescript
import { filterByNetwork, CapabilityFilter } from "./tools/network-capability-filter/src/index.js";

// Pure function — no side effects
const result = filterByNetwork(tools, "base-sepolia");
console.log(result.available); // tools that support base-sepolia
console.log(result.pruned);    // tools that don't, with reasons

// Stateful class — optional observability
const filter = new CapabilityFilter(tools, obsSink);
const available = filter.availableFor("base");

// Validate pool before use
const { valid, issues } = filter.validate();
```

## NetworkScopedTool type

Any object with `name` and `networks` satisfies the interface:

```typescript
interface NetworkScopedTool {
  readonly name: string;
  readonly description?: string | undefined;
  readonly networks: readonly string[];
}
```

Compose with your own tool schema:

```typescript
interface MyTool extends NetworkScopedTool {
  run(input: MyInput): Promise<MyOutput>;
}
```

## Observability

When `CapabilityFilter` prunes tools, it emits a `capability_filter` obs event:

```json
{
  "kind": "tool_call",
  "name": "capability_filter",
  "ok": true,
  "attributes": {
    "network": "base-sepolia",
    "available_count": 3,
    "pruned_count": 1,
    "pruned_names": ["deployToken"],
    "pruned_reasons": ["Tool \"deployToken\" does not support network \"base-sepolia\". Supported: base"]
  }
}
```

## Example

```
tsx tools/network-capability-filter/examples/bankr-filter.ts
```

See `examples/bankr-filter.ts` — demonstrates filtering the bankr tool pool across `base`, `base-sepolia`, and an unsupported network.

## Research source

`research/2026-05-27-coinbase-agentkit.md` — § "Capability scoping":
> Tools should declare `networks: ["base", "base-sepolia"]` alongside their input schema. Dispatchers — or soul bodies — can filter before calling, preventing silent no-ops when a tool isn't available on the current chain.
