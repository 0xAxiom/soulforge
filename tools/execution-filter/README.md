# tools/execution-filter

`before_tool_call` / `after_tool_call` intercept runner for soulforge agents. Implements the execution filter pattern from `souls/examples/execution-filter-soul.md` and `docs/ARCHITECTURE.md` § "Execution Filter Pattern".

Informed by Semantic Kernel's filter middleware system (`research/2026-05-24-semantic-kernel-maf.md`): `before_function_call` and `after_function_call` are the enforced injection points for observability, safety, and cost tracking — not optional add-ons.

## Why

The filter soul spec was written but had no TypeScript implementation. This module closes that gap: a pure, embeddable intercept runner that wraps any tool call without modifying it.

The filter **owns interception policy**. Downstream agents own task policy. Neither modifies the other.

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

| Check | Config field | Blocks? |
|---|---|---|
| Spending cap | `spendingCapUsd` | Yes — `spending_cap_exceeded` |
| Domain allowlist | `domainAllowlist` | Yes — `domain_not_allowed` |
| PII in inputs | `piiPatterns` + `piiUnauthorizedTools` | Yes — `pii_in_input` |
| Rate limit | `maxCallsPerTool` | Yes — `rate_limit_exceeded` |

All checks are **synchronous, deterministic rule evaluation** — no LLM calls. Per the soul spec: "a filter that adds more latency than the call it wraps is misconfigured."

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
