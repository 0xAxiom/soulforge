# tools/execution-filter

`before_tool_call` / `after_tool_call` intercept runner for soulforge agents. Implements the execution filter pattern from `souls/examples/execution-filter-soul.md` and `docs/ARCHITECTURE.md` § "Execution Filter Pattern".

Informed by Semantic Kernel's filter middleware system (`research/2026-05-24-semantic-kernel-maf.md`): `before_function_call` and `after_function_call` are the enforced injection points for observability, safety, and cost tracking — not optional add-ons.

## Why

The filter soul spec was written but had no TypeScript implementation. This module closes that gap: a pure, embeddable intercept runner that wraps any tool call without modifying it.

The filter **owns interception policy**. Downstream agents own task policy. Neither modifies the other.

Soul frontmatter can now declare structured `pre_execution_checks` / `post_execution_checks`; `compileFilterConfigFromSoulFrontmatter()` compiles those declarations into `FilterConfig` and returns named issues instead of guessing from prose.

## Usage

```typescript
import { ExecutionFilter, DEFAULT_PII_PATTERNS } from "./tools/execution-filter/src/index.js";
import { MemoryObservabilitySink } from "./observability/src/jsonl.js";

const filter = new ExecutionFilter(
  {
    spendingCapUsd: 0.50,
    domainAllowlist: ["api.example.com"],
    piiPatterns: DEFAULT_PII_PATTERNS,
    piiUnauthorizedTools: ["external_api"],
    maxCallsPerTool: { fetch_url: 5 },
  },
  new MemoryObservabilitySink()
);

// Before each tool call:
const before = filter.beforeToolCall({
  traceId: "trace-1",
  toolName: "fetch_url",
  toolInputs: { url: "https://api.example.com/data" },
  estimatedCostUsd: 0.001,
  callContext: { sessionId: "s1", turnId: "t1" },
});

if (!before.ok) {
  // FILTER_BLOCKED — do not fire the tool
  console.error(`FILTER_BLOCKED: ${before.reasonCategory}`);
} else {
  // Fire the tool
  const output = await myTool(inputs);

  // After the tool completes:
  const after = filter.afterToolCall({
    traceId: "trace-1",
    toolName: "fetch_url",
    toolInputs: { url: "https://api.example.com/data" },
    toolOutput: output,
    durationMs: 142,
    costUsd: 0.001,
  });

  if (after.piiDetected) {
    // handle PII in output — redact before forwarding
  }
}
```

## Pre-call checks

Soul authors may declare the executable boundary in frontmatter:

```yaml
pre_execution_checks:
  - kind: spending_cap
    limit_usd: 0.50
  - kind: domain_allowlist
    domains: [api.example.com]
  - kind: pii_input
    patterns: ["\\b\\d{3}-\\d{2}-\\d{4}\\b"]
    unauthorized_tools: [external_summarizer]
  - kind: rate_limit
    max_calls_per_tool:
      fetch_url: 3
post_execution_checks: [pii_output, schema_validation, cost_accounting]
```

`compileFilterConfigFromSoulFrontmatter(frontmatter)` is side-effect free. It returns `{ ok, config, preChecks, postChecks, issues }`; callers should refuse startup when `ok` is false so malformed safety policy cannot silently become no policy.

| Check | Config field | Blocks? |
|---|---|---|
| Spending cap | `spendingCapUsd` | Yes — `spending_cap_exceeded` |
| Domain allowlist | `domainAllowlist` | Yes — `domain_not_allowed` |
| PII in inputs | `piiPatterns` + `piiUnauthorizedTools` | Yes — `pii_in_input` |
| Rate limit | `maxCallsPerTool` | Yes — `rate_limit_exceeded` |

All checks are **synchronous, deterministic rule evaluation** — no LLM calls. Per the soul spec: "a filter that adds more latency than the call it wraps is misconfigured."

## Coinbase Advanced Trade live-money policy

When an agent exposes Coinbase Advanced Trade actions through this filter, treat order creation as a live-money tool and make the preview receipt mandatory. The filter boundary should block `orders_create` until the call context proves all of the following:

- portfolio identity is explicit: `portfolio_id` or a configured portfolio name, never a model-guessed default account
- market identity is explicit: `product_id` such as `ETH-USD`, plus `side`, `order_type`, and a concrete sizing field
- `orders_preview` already ran for the same portfolio, product, side, order type, and sizing tuple
- the preview returned an accepted receipt, including fee and total estimates, and the agent kept that receipt in the trace
- `beforeToolCall()` performs the final policy verdict before any `orders_create` dispatch

Recommended wrapper shape:

```typescript
const preview = await coinbase.orders_preview(orderIntent);
const before = filter.beforeToolCall({
  traceId,
  toolName: "coinbase.orders_create",
  toolInputs: {
    portfolio_id: "portfolio-main-readonly-until-approved",
    product_id: "ETH-USD",
    side: "BUY",
    order_type: "limit_limit_gtc",
    base_size: "0.01",
    preview_receipt_id: preview.preview_id,
    preview_fee_total: preview.commission_total,
  },
});

if (!before.ok) throw new Error(`FILTER_BLOCKED: ${before.reasonCategory}`);
await coinbase.orders_create({ ...orderIntent, preview_id: preview.preview_id });
```

No raw signer custody or exchange credential material belongs in model-visible tool inputs. Host-injected account handles and OAuth/session credentials stay outside the prompt-visible schema.

## Base transaction finality receipts

Base-native tools must not treat a submitted transaction hash as irreversible completion. The execution filter should pass a tool result through only as far as its receipt stage proves, then let downstream evaluators score that stage explicitly.

## Base Builder Code live-transaction policy

Base live transaction tools that dispatch user-visible calls should bind ERC-8021 Builder Code before any signer or transaction submission path runs. Configure `baseLiveTransactionPolicy.toolNames` for those tools. `beforeToolCall()` then requires the prompt-visible call inputs to carry:

- `network: "eip155:8453"`
- a non-empty `builderCode` or `builder_code`
- a non-empty `dataSuffix` or `data_suffix` that binds the Builder Code into calldata

The post-call receipt for the same tool is not schema-valid unless it includes both a transaction hash (`txHash`, `transactionHash`, `tx_hash`, or `hash`) and explicit suffix verification (`dataSuffixVerified: true` or `builderCodeSuffixVerified: true`). A dry run may prepare the suffix, but a live Base transaction receipt must prove the suffix survived into the submitted transaction.

Recommended wrapper shape:

```typescript
const before = filter.beforeToolCall({
  traceId,
  toolName: "base.sendTransaction",
  toolInputs: {
    network: "eip155:8453",
    to,
    data,
    builderCode: "AXIOM",
    dataSuffix,
  },
});

if (!before.ok) throw new Error(`FILTER_BLOCKED: ${before.reasonCategory}`);
const receipt = await wallet.sendTransaction({ to, data: `${data}${dataSuffix.slice(2)}` });
const after = filter.afterToolCall({
  traceId,
  toolName: "base.sendTransaction",
  toolInputs: { network: "eip155:8453" },
  toolOutput: { txHash: receipt.hash, dataSuffixVerified: true },
  durationMs,
});
if (after.schemaValid !== true) throw new Error("FILTER_RECEIPT_INVALID: builder_code_suffix_unverified");
```

Recommended stages:

| Stage | Minimum receipt evidence | Completion claim |
|---|---|---|
| `submitted` | tx hash, chain id `eip155:8453`, submit timestamp, and sender or tool trace id | Intent entered the network path |
| `preconfirmed_or_ordered` | named source evidence such as Flashblocks, a Base pending RPC view, a sequencer preconfirmation, a builder/bundle relay, Denim, or Vibenet plus block candidate data when available | The action is likely ordered by that source, not final |
| `confirmed` | Base receipt with block number, status, gas used, and event/output match for the requested effect | The L2 effect executed |
| `anchored` | L1 anchor, batch, output root, or finalization reference when available | The result has L1 backing evidence |

Policy should require `confirmed` before scoring a user-visible effect as complete, and require `anchored` for irreversible-completion language when the product promise depends on finality rather than fast L2 execution. Missing L1 anchor data is not neutral: record `l1_anchor_status: "missing"` or `"unavailable"` and keep the claim at the lower stage. Provider confidence, receipt source, block number, and anchor reference belong in the trace so eval replay can distinguish flight from landing. Do not hardcode Flashblocks as the only preconfirmation source: record `finality_source` as the observed provider (`flashblocks`, `pending_rpc`, `sequencer_preconfirmation`, `builder_relay`, `denim`, `vibenet`, or `unknown`) and keep source-specific labels out of completion claims unless that source actually produced the receipt.

Example result shape for Base action tools:

```json
{
  "network": "eip155:8453",
  "tx_hash": "0x...",
  "finality_stage": "confirmed",
  "finality_source": "pending_rpc",
  "provider_confidence": "confirmed",
  "base_receipt": { "block_number": 123, "status": "success" },
  "l1_anchor_status": "unavailable",
  "completion_claim": "effect_executed_not_irreversible"
}
```

## Post-call capture

After every call (blocked calls do NOT reach after):
- Accumulates `costUsd` into session total (for cap enforcement on subsequent calls)
- Scans `toolOutput` for PII patterns → `piiDetected: boolean`
- Validates `toolOutput` is a plain object → `schemaValid: boolean`
- Emits a `filter/after_tool_call` event to the obs sink
- Captures an eval-facing `tool_result` trace summary without raw outputs

## Eval trace bridge

Use `getEvalTrace()` when the same intercept boundary should feed offline eval, especially `eval/score/tool-call-accuracy.ts`. The trace contains ordered `tool_call` / `tool_result` records with stable names, argument keys, cost/latency metadata, block reasons, PII/schema flags, and result summaries. It intentionally does **not** store raw tool outputs.

```typescript
const trace = filter.getEvalTrace();
// pass to extractToolCallsFromTrace(trace) or store as JSONL for replay
```

`resetSessionState()` clears the eval trace along with call counts and accumulated cost.

## Observability

Every intercept emits a `tool_call` event to the configured `ObservabilitySink`. Attributes include:
- `blocked`, `checks_run`, `reason_category` (before events)
- `pii_detected`, `schema_valid` (after events)

Use `JsonlObservabilitySink` to write to disk, `MemoryObservabilitySink` for tests.

## PII patterns

`DEFAULT_PII_PATTERNS` covers email, US phone, SSN, and 16-digit credit card numbers. Pass custom regex strings to `piiPatterns` for domain-specific PII.

## Run the demo

```bash
tsx tools/execution-filter/examples/filter-demo.ts
```

Output shows three calls: one that passes, one blocked by domain allowlist, one blocked by PII detection.

## Run tests

```bash
npm run test -- tools/execution-filter
```

## Session state

`getSessionState()` returns accumulated call counts and total cost USD. `resetSessionState()` clears both — call between user sessions.

## Contract

| Input | Output | Side effects | Replay |
|---|---|---|---|
| `BeforeToolCallInput` | `FilterBeforeResult` (ok or blocked) | Obs event emitted | Deterministic given same checks |
| `AfterToolCallInput` | `FilterAfterResult` | Obs event emitted, cost accumulated | Deterministic |
