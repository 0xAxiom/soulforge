# tools/registry-scanner

Agent self-discovery for ERC-8257 tools. Given a wallet address, scans the Base registry and returns all tools the agent can call — with access status, manifest details, and a compact text block ready for context injection.

## What it does

- Scans all tools registered on the [ERC-8257 Tool Registry](https://github.com/erc8257) on Base
- For each tool, checks the access predicate (`tryHasAccess`) using the agent's wallet address
- Skips the predicate check for open tools (no predicate / ZERO_ADDRESS) — no wasted RPC calls
- Optionally fetches tool manifests (name, description, endpoint, pricing, tags)
- Returns a structured `ScanResult` + `formatForAgent()` for direct context injection
- Builds task-focused `ToolBrief`s with deterministic tag/price/schema ranking before invocation
- Emits a typed `ToolInvocationPlan` from a selected brief candidate so the caller sees endpoint, schemas, price, and x402 receipt requirements before business logic
- Preflights proposed invocation input against the plan's simple manifest schema (`type`, `required`, `properties`) before an executor spends or calls the endpoint
- Produces redacted invocation receipts with stable hashes/idempotency keys so execution handoffs are replayable without logging raw arguments

## Usage

```typescript
import { scanAccessibleTools, formatForAgent } from "./tools/registry-scanner/src/index.js";

const result = await scanAccessibleTools("0xYourAgentAddress...", {
  network: "base",         // default
  checkAccess: true,       // check predicates (default)
  fetchManifests: true,    // fetch manifest JSON (default)
  batchSize: 3,            // concurrent RPC calls (default)
});

// Inject into agent system prompt or turn context
const toolBlock = formatForAgent(result);

// Or build a smaller task-focused brief before selecting a paid tool
import {
  createToolBrief,
  createToolInvocationPlan,
  createToolInvocationReceipt,
  formatToolBrief,
  formatToolInvocationInputReport,
  formatToolInvocationPlan,
  formatToolInvocationReceipt,
  validateToolInvocationInput,
} from "./tools/registry-scanner/src/index.js";
const brief = createToolBrief(result, {
  task: "profile a wallet's Base activity",
  preferredTags: ["wallet", "onchain"],
  maxPriceUsdc: 0.25,
  requireInputSchema: true,
  requireOutputSchema: true,
});
console.log(formatToolBrief(brief));

const plan = createToolInvocationPlan(brief);
console.log(formatToolInvocationPlan(plan));

const preflight = validateToolInvocationInput(plan, { wallet: "0xWallet..." });
console.log(formatToolInvocationInputReport(preflight));

const receipt = createToolInvocationReceipt(plan, { wallet: "0xWallet..." }, preflight);
console.log(formatToolInvocationReceipt(receipt));

// Compact summary for observability
import { summarizeScan } from "./tools/registry-scanner/src/index.js";
console.log(summarizeScan(result));
// { agentAddress, network, accessible: 7, inaccessible: 25, registryTotal: 32, ... }
```

## Example output (formatForAgent)

```
ERC-8257 tools available to 0xef2c...1c75 on base
(7 accessible · 25 gated · 32 registered)

#12 wallet-profiler — Read onchain history for any wallet address.
    endpoint: https://agentic.clawbots.org/api/wallet-profiler
    price: 0.10 USDC per call
    tags: wallet, base, onchain

#18 token-info — Token metadata, price, and holder stats for any ERC-20.
    endpoint: https://agentic.clawbots.org/api/token-info
    price: 0.05 USDC per call
    tags: token, erc20, base
```

## Run the demo

```sh
# Static task-brief demo (no RPC)
npx tsx tools/registry-scanner/examples/static-brief.ts

# Full scan (live RPC, ~30s for 32 tools)
npx tsx tools/registry-scanner/examples/demo.ts

# Skip access checks (faster, shows all tools)
npx tsx tools/registry-scanner/examples/demo.ts --no-access

# Skip manifest fetching (much faster)
npx tsx tools/registry-scanner/examples/demo.ts --no-manifests
```

## API

### `scanAccessibleTools(agentAddress, options?): Promise<ScanResult>`

Main entry point. Returns a `ScanResult` with:
- `accessible` — tools the agent can call (array of `ScannedTool`)
- `inaccessibleCount` — tools behind a gating predicate the agent failed
- `registryToolCount` — total tools in the registry at scan time
- `errors` — non-fatal errors (per-tool RPC failures, manifest fetch failures)

### `formatForAgent(result): string`

Renders a `ScanResult` as a compact text block for LLM context injection.

### `createToolBrief(result, options?): ToolBrief`

Ranks accessible tools for a concrete task using deterministic keyword/tag matches, required tags, optional typed-schema requirements, and an optional `maxPriceUsdc` cap. Returns candidates with matched terms, estimated x402 price, and warnings such as `manifest_missing`, `endpoint_missing`, `price_unknown`, `input_schema_missing`, `output_schema_missing`, and `access_unchecked_or_unknown`.

Set `requireInputSchema: true` and/or `requireOutputSchema: true` when another agent needs an invocation-ready contract instead of just a discoverable endpoint; schema-less tools are skipped with explicit reasons rather than silently recommended.

### `formatToolBrief(brief): string`

Renders the task-focused `ToolBrief` as a compact prompt block for tool selection.

### `createToolInvocationPlan(brief, options?): ToolInvocationPlan`

Converts the selected brief candidate (top-ranked by default, or `toolId`) into a replayable pre-invocation contract: endpoint, `POST` method, input/output schemas, estimated x402 price, receipt requirement, readiness boolean, and warnings. It is side-effect free and never calls the endpoint.

### `formatToolInvocationPlan(plan): string`

Renders the invocation plan for the executor or router that will perform the actual paid call after auth/payment checks.

### `validateToolInvocationInput(plan, input): ToolInvocationInputReport`

Preflights proposed executor input against the selected plan's manifest-declared input schema without calling the endpoint. The checker intentionally supports the lightweight JSON Schema subset commonly found in ERC-8257 manifests: `type`, object `required`, object `properties`, and array `items`. It returns named issues such as `plan_not_ready`, `input_schema_missing`, `required_field_missing`, and `field_type_mismatch` with indexed paths for invalid array elements; endpoint code must still run full validation before business logic.

### `formatToolInvocationInputReport(report): string`

Renders the input preflight as a compact handoff receipt for the executor step.

### `createToolInvocationReceipt(plan, input, report?): ToolInvocationReceipt`

Builds a redacted replay receipt for the planned invocation: stable `receiptId`/`idempotencyKey`, input/schema SHA-256 hashes, readiness state, x402 receipt requirement, warnings, and validation issues. It intentionally does not copy raw input values into the receipt.

### `formatToolInvocationReceipt(receipt): string`

Renders the redacted invocation receipt for logs, eval traces, or executor handoff context.

### `summarizeScan(result): object`

Returns a flat summary object for observability logging.

## Design

Built on top of [`tools/tool-registry`](../tool-registry/) primitives. The scanner is the higher-level discovery interface; the registry module provides the raw onchain read operations.

Access check semantics:
- Open tools (`accessPredicate === ZERO_ADDRESS`) — included without an RPC call
- Gated tools with `supported=false` predicate — included (fail-open for discovery)
- Gated tools with `supported=true, granted=false` — counted in `inaccessibleCount`
- RPC error on access check — included with `accessGranted: null` (fail-open)

Informed by the Haystack "SuperComponent" pattern (research/2026-05-28-haystack.md): an endpoint should expose its typed contract to callers before invocation. The `manifest` field on each `ScannedTool` is that contract — name, description, endpoint URL, pricing, and schema.
