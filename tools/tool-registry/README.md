# tools/tool-registry

ERC-8257 Agent Tool Registry primitives for reading, validating, and registering tools on-chain.

## What this does

The [ERC-8257 Tool Registry](https://github.com/ProjectOpenSea/tool-registry) is an on-chain registry where agents register their tools with metadata URIs, manifest hashes, and optional access predicates. OpenSea's `@opensea/tool-sdk` builds on top of this.

This module provides:

| Function | Purpose |
| --- | --- |
| `getRegistryState(network)` | Registry name, version, tool count |
| `getToolConfig(toolId, network)` | Creator, metadataURI, manifestHash, accessPredicate |
| `checkAccess(toolId, account, network)` | Whether an address has access via the tool's predicate |
| `scanTools(network, options)` | Walk all registered tools (with optional manifest fetch) |
| `fetchManifest(uri)` | Fetch and parse a tool's metadata manifest |
| `validateManifest(manifest)` | Validate manifest against the ToolManifest schema |
| `buildManifest(descriptor)` | Build a manifest from a tool descriptor |
| `buildRegisterToolCalldata(params)` | Generate unsigned calldata for `registerTool()` |
| `planRegistration(descriptor, options)` | Full registration plan: manifest + hash + calldata |

## Contract

| Field | Value |
| --- | --- |
| Standard | ERC-8257 |
| Contract | `0x265BB2DBFC0A8165C9A1941Eb1372F349baD2cf1` |
| Networks | Base mainnet, Ethereum mainnet |
| SDK | `@opensea/tool-sdk` (npm) |
| Reference | `github.com/ProjectOpenSea/tool-registry` |

## Usage

```typescript
import {
  getRegistryState,
  getToolConfig,
  checkAccess,
  scanTools,
  planRegistration,
} from "./tools/tool-registry/src/index.js";

// Read registry state
const state = await getRegistryState("base");
console.log(`${state.toolCount} tools registered`);

// Inspect a specific tool
const config = await getToolConfig(9, "base");
console.log(config.metadataURI);

// Check if an address has access
const access = await checkAccess(9, "0x523E...", "base");
console.log(access.granted);

// Scan all tools with manifests
const { tools } = await scanTools("base", { fetchManifests: true });

// Plan a registration (generates unsigned calldata)
const plan = planRegistration({
  slug: "my-tool",
  name: "My Tool",
  description: "Does useful things",
  endpoint: "https://example.com/api/tools/my-tool",
  priceUsdc: "0.01",
  payTo: "0x...",
});
// plan.calldata.data → send via wallet to register on-chain
```

## Design decisions

**Zero deps beyond zod.** Uses raw JSON-RPC instead of viem/ethers. Every function is self-contained and copyable.

**Read-only by default.** Write operations return unsigned calldata — the caller handles signing. No private key touches this module.

**Network-aware.** ERC-8257 is deployed on both Base and Ethereum. Pass `"base"` or `"ethereum"` to any function.

**Manifest validation.** `validateManifest()` checks structure before registration. Bad manifests are caught at build time, not after gas is spent.

## Run the demo

```bash
npx tsx tools/tool-registry/examples/demo.ts
```
