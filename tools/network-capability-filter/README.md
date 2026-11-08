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

For Robinhood Chain Testnet, use the canonical SoulForge id `robinhood-testnet`:

```yaml
---
name: robinhood-wallet-profiler
description: Read wallet state on Robinhood Chain Testnet
networks: [robinhood-testnet]
---
```

The filter reads `networks` and gates dispatch — no runtime logic in the tool itself.

## Known networks

`filterByNetwork` normalizes common aliases before matching, so callers can pass a slug, numeric chain id, or CAIP-2 id. `getKnownNetwork()` returns wallet/RPC metadata for known networks.

| Canonical id | Aliases | Chain ID | RPC | Explorer | Parent |
| --- | --- | ---: | --- | --- | --- |
| `base` | `8453`, `eip155:8453`, `Base` | 8453 | `https://mainnet.base.org` | `https://basescan.org` | `eip155:1` |
| `base-sepolia` | `84532`, `eip155:84532`, `Base Sepolia` | 84532 | `https://sepolia.base.org` | `https://sepolia.basescan.org` | `eip155:11155111` |
| `robinhood-testnet` | `rh-testnet`, `46630`, `eip155:46630`, `Robinhood Chain Testnet` | 46630 | `https://rpc.testnet.chain.robinhood.com/rpc` | `https://explorer.testnet.chain.robinhood.com` | `eip155:11155111` |

Robinhood Chain metadata is sourced from `https://chainid.network/chains.json` (`Robinhood Chain Testnet`, chain ID `46630`). Mainnet metadata is intentionally absent until a public chain id/RPC is available.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `filterByNetwork` | tools[], network string | `FilterResult` | None | Deterministic — same inputs, same output |
| `CapabilityFilter.forNetwork` | network string | `FilterResult` | Optional obs event on pruning | Deterministic; obs event is append-only |
| `CapabilityFilter.availableFor` | network string | `T[]` | Optional obs event on pruning | Same as forNetwork |
| `CapabilityFilter.validate` | — | `ValidationReport` | None | Deterministic |

## API

```typescript
import {
  CapabilityFilter,
  filterByNetwork,
  fromAgentKitProviders,
  getKnownNetwork,
} from "./tools/network-capability-filter/src/index.js";

// Pure function — no side effects
const result = filterByNetwork(tools, "rh-testnet");
console.log(result.network);   // "robinhood-testnet"
console.log(result.available); // tools that support Robinhood Chain Testnet
console.log(result.pruned);    // tools that don't, with reasons

// Known network metadata for wallet/RPC setup
const robinhood = getKnownNetwork("eip155:46630");
console.log(robinhood?.rpcUrls[0]); // https://rpc.testnet.chain.robinhood.com/rpc

// Stateful class — optional observability
const filter = new CapabilityFilter(tools, obsSink);
const available = filter.availableFor("base");

// Validate pool before use
const { valid, issues } = filter.validate();
```

## AgentKit provider bridge

AgentKit-style providers often expose `supportsNetwork(network)` instead of a static `networks` array. Convert them once before filtering or exporting an MCP tool list:

```typescript
const providers = fromAgentKitProviders([
  { name: "base-wallet", supportsNetwork: (network) => network === "base" },
  { name: "base-pay", supportsNetwork: (network) => network === "eip155:8453" },
]);

const baseTools = filterByNetwork(providers, "8453").available;
```

The adapter probes known SoulForge network ids plus CAIP-2 and decimal chain-id aliases by default. Providers that support none of the probed networks get `networks: []`, so `CapabilityFilter.validate()` and `filterByNetwork()` keep them out of model and MCP listings with an explicit pruning reason.

### MCP export boundary

When wrapping Coinbase AgentKit MCP exports, apply the static filter **before** the MCP server publishes `tools/list`. Do not call `getMcpTools(agentKit)` over the full provider set and hope clients infer network support later.

```typescript
import { getMcpTools } from "@coinbase/agentkit-model-context-protocol";
import { filterByNetwork, fromAgentKitProviders } from "./tools/network-capability-filter/src/index.js";

const networkScopedProviders = fromAgentKitProviders(agentKitProviders, {
  candidateNetworks: ["base", "base-sepolia"],
});
const baseProviders = filterByNetwork(networkScopedProviders, "eip155:8453").available;
const agentKit = createAgentKit({ actionProviders: baseProviders });

export const { tools, resources, prompts } = getMcpTools(agentKit);
```

The invariant is order, not package choice: provider allowlists and network pruning happen before `getMcpTools(agentKit)`, and `tools/list` only sees the already-pruned provider set. If an AgentKit export seam does not preserve enough metadata to prune safely, filter providers before constructing AgentKit rather than after publication.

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

### Validate the pool before publication

`CapabilityFilter.validate()` fails closed on empty `networks` arrays, duplicate tool names, and unknown network declarations. Run it before exposing a tool pool to an agent or MCP `tools/list`; otherwise a typo can silently make a capability unavailable or two descriptors can make lookup ambiguous.

```ts
const report = filter.validate();
if (!report.valid) throw new Error(report.issues.join("; "));
```

## Research source

`research/2026-05-27-coinbase-agentkit.md` — § "Capability scoping":
> Tools should declare `networks: ["base", "base-sepolia"]` alongside their input schema. Dispatchers — or soul bodies — can filter before calling, preventing silent no-ops when a tool isn't available on the current chain.
