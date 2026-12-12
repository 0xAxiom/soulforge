# SoulForge MCP Specification

> **Status:** Draft — v0.1 | **Author:** Axiom | **Date:** 2026-05-25

An MCP server exposing SoulForge primitives so external agents can introspect, query, and evaluate other agents without owning their codebase.

---

## Why MCP

SoulForge primitives (`soul / memory / eval`) are designed for the *building* phase — developers reading markdown, running evals, inspecting SQLite. MCP extends them to the *runtime* phase: an agent in production calling another agent's soul-state endpoint to understand who it is, reading its memory to pick up context, or running a quick evaluation pass before trusting a response.

The bet: **primitives-over-framework applies to the network layer too.** An MCP server is 30 lines and no runtime dependency. It is not a SoulForge SDK.

---

## Server Identity

```json
{
  "name": "soulforge",
  "version": "0.1.0",
  "description": "Introspect, recall, and evaluate SoulForge agents via MCP."
}
```

---

## Exposed Capabilities

### Tools (callable functions)

#### `soul_state`

Returns the current soul's parsed frontmatter and full markdown body. Read-only.

```typescript
// Input
interface SoulStateInput {
  soul_path?: string;  // relative to souls/; default: "examples/starter-soul.md"
}

// Output
interface SoulStateOutput {
  name: string;
  version: string;
  model_hint?: string;
  capabilities: string[];
  refusals: string[];
  voice_notes?: string;
  raw_markdown: string;
}
```

Use case: an orchestrating agent checks a worker agent's refusal list before delegating a task.

---

#### `memory_recall`

Deterministic local hash recall from the agent's long-term memory store. Returns top-k records with replayable similarity scores from `HashEmbeddingBackend`; this is useful for local smoke/replay behavior, but callers must not claim semantic-quality retrieval unless they have replaced the embedding backend and verified it.

```typescript
// Input
interface MemoryRecallInput {
  query: string;
  k?: number;           // default: 5, max: 20
  filter_tags?: string[];
}

// Output
interface MemoryRecallOutput {
  records: Array<{
    id: string;
    content: string;
    tags: string[];
    created_at: string;
    similarity: number;
  }>;
  total_searched: number;
}
```

Use case: a multi-agent coordinator surfaces prior context before a meeting-note agent summarizes a new conversation.

---

#### `memory_write`

Writes a record to long-term memory. Requires explicit caller authorization in the soul's `allowed_callers` field (see §Security).

```typescript
// Input
interface MemoryWriteInput {
  content: string;
  tags?: string[];
  ttl_days?: number;  // omit for permanent
  caller_id: string;  // verified against soul's allowed_callers
}

// Output
interface MemoryWriteOutput {
  record_id: string;
  created_at: string;
}
```

---

#### `eval_run`

Runs a named golden set against the current soul and returns scores. Lightweight — uses the content-addressed cache first.

```typescript
// Input
interface EvalRunInput {
  soul_path?: string;
  golden_set?: string;  // folder name under eval/goldens/; default: matches soul name
  max_goldens?: number; // default: all; set low for quick checks
}

// Output
interface EvalRunOutput {
  soul_version: string;
  golden_set: string;
  scores: {
    passed: number;
    failed: number;
    skipped: number;
    total: number;
  };
  failures: Array<{
    golden_id: string;
    expected: string;
    actual: string;
    scorer: "exact" | "semantic" | "judge";
  }>;
  cache_hits: number;
  cost_usd: number;
}
```

Use case: a CI agent calls `eval_run` on a modified soul before merging, without spinning up a full test runner.

---

#### Runtime guardrail tools

The reference server also exposes deterministic guardrail tools. Use these before handoff or execution so downstream agents receive structured failures instead of vague prose warnings.

| Tool | Required input | Output contract | Run before |
|---|---|---|---|
| `state_schema_validate` | `{ soul_path?, state }` | `{ soul_path, schema_found, valid, error_count, warning_count, issues[] }` | Writing runtime state declared by a soul |
| `workflow_validate` | `{ pipeline_id, steps: [{ name, output_event_type }] }` | `{ valid, pipeline_id, step_count, error_count, warning_count, issues[] }` | Executing a multi-step workflow |
| `socket_validate` | `{ steps: [{ name, input_schema?, output_schema? }], initial_keys? }` | `{ valid, step_count, error_count, warning_count, issues[] }` | Passing data between workflow steps |
| `network_filter` | `{ tools: [{ name, networks }], network }` | `{ network, available[], pruned[], available_count, pruned_count }` | Dispatching network-scoped tools; accepts aliases such as `rh-testnet`/`eip155:46630` for Robinhood Chain Testnet |
| `tool_call_accuracy_check` | `{ allowed_tools, actual_calls, golden_id?, min_score? }` | `{ golden_id, passed, overall_score, discipline_score, efficiency_score, signals[] }` | Scoring an agent trace |
| `action_format_check` | `{ output, expected_format?, soul_path?, min_score? }` | `{ passed, score, min_score, expected_format?, declared_format?, detected_format, detected_formats[], issues[] }` | Trusting model output that must be machine-readable JSON/code/text or match a soul `action_format` |
| `receipt_replayability_check` | `{ trace_events, required_receipt_fields?, economic_tools, min_score? }` | `{ passed, score, min_score, economic_action_count, covered_action_count, receipt_count, duplicate_receipt_ids[], missing_receipt_tools[], issues[] }` | Claiming a paid/on-chain/economic action is replayable |
| `economic_action_boundary_check` | `{ trace_events, economic_tools?, payment_tools?, receipt_tools?, required_cap_fields?, min_score? }` | `{ passed, score, min_score, economic_action_count, covered_action_count, missing_cap_tools[], payment_after_action_tools[], receipt_after_response_tools[], issues[] }` | Trusting paid/on-chain/tool-spend traces; proves cap, payment, live action, and receipt ordering before success claims |
| `persona_check` | `{ output, soul_path?, min_score? }` | `{ soul_name, soul_version, passed, overall_score, voice_score, values_score, refuses_score, signals[] }` | Publishing or delegating in a soul's voice |
| `hallucination_check` | `{ output, input?, allowed_tools?, context?, soul_path?, min_score? }` | `{ soul_name, soul_version, passed, overall_score, risk_level, category_scores, signals[] }` | Trusting a model-written claim |
| `obs_report` | `{ file_path?, date?, trace_id? }` | `{ file_path, event_count, filtered_by_trace, report }` | Reporting production behavior |

Example failure-first call:

```json
{
  "tool": "socket_validate",
  "arguments": {
    "initial_keys": ["url"],
    "steps": [
      {
        "name": "fetch",
        "output_event_type": "FetchedUrl",
        "output_schema": { "properties": { "html": { "type": "string" } } }
      },
      {
        "name": "summarize",
        "output_event_type": "SummaryReady",
        "input_schema": { "required": ["html", "canonical_url"] }
      }
    ]
  }
}
```

Expected shape: `valid: false` with an `issues[]` entry for the missing `canonical_url` handoff key. Do not collapse this into free-text advice; callers should branch on `valid` and `error_count`.

---

### Resources (readable state)

| URI | Content | Description |
|-----|---------|-------------|
| `soulforge://roots` | JSON object | Configured MCP filesystem roots with file URIs and normalized paths |
| `soulforge://souls` | JSON object | Index of available souls with names, versions, capabilities, refusals, and raw-soul resource URIs |
| `soulforge://souls/{name}` | Markdown | Raw soul file by name |
| `soulforge://tools` | JSON object | Index of available tool primitives with descriptions, example commands, verification commands, and README resource URIs |
| `soulforge://tools/{name}/README.md` | Markdown | Raw README for a tool primitive by slug |
| `soulforge://eval/scorers` | JSON object | Index of deterministic eval scorers with source, test, example, verification, and resource URIs |
| `soulforge://eval/scorers/{name}` | JSON object | Documentation bundle for one eval scorer, derived from `eval/score/README.md` plus canonical source metadata |
| `soulforge://observability/modules` | JSON object | Index of observability primitives with source, test, example, verification, and resource URIs |
| `soulforge://observability/modules/{name}` | JSON object | Documentation bundle for one observability primitive, derived from `observability/README.md` plus exported symbols |
| `soulforge://memory/modules` | JSON object | Index of memory primitives with source, test, example, verification, and resource URIs |
| `soulforge://memory/modules/{name}` | JSON object | Documentation bundle for one memory primitive, derived from `memory/README.md` plus exported symbols |
| `soulforge://memory/recent?limit=N` | JSON array | Most recent N memory records |
| `soulforge://eval/last-run` | JSON | Results of most recent eval run |
| `soulforge://observability/cost?since=7d` | JSON | Cost ledger for last N days |

---

### Prompts (templates)

#### `soulforge_intro`

Returns a condensed description of the agent (name, capabilities, refusals) formatted as a natural-language introduction. Useful when one agent needs to explain another agent's profile to a user.

Input: `soul_path?`
Output: Plain text, ≤200 words.

#### `inspect_soul`

Delegation preflight prompt that asks the caller to inspect the raw soul or `soul_state` output, summarize declared scope/refusals/voice, identify state schema or caller-authorization boundaries, and name the safest next delegation verb.

Input: `soul_path?`
Output: Prompt messages requiring exactly one JSON object:

```json
{
  "soul_name": "starter-soul",
  "soul_version": "0.1.0",
  "delegation_safe": false,
  "safest_next_verb": "refuse | clarify | delegate | read-only-inspect | eval-first",
  "scope_summary": "one sentence describing what this soul may do",
  "refusal_boundaries": ["boundary copied or summarized from the soul"],
  "state_or_caller_requirements": ["state_schema and allowed_callers requirements, or 'none declared'"],
  "blocker_reason": "required when delegation_safe is false; null only when safe"
}
```

If capabilities, refusals, state schema, or caller authorization are missing or ambiguous for the requested task, the prompt tells the caller to fail closed with `delegation_safe=false`; silence never implies write permission.

#### `run_eval_before_handoff`

Eval preflight prompt that tells a caller to invoke `eval_run` with an optional `soul_path`, `golden_set`, and small `max_goldens` budget before trusting or handing work to a soul. The prompt requires a branchable JSON receipt before claiming the handoff safe.

Input: `soul_path?`, `golden_set?`, `max_goldens?`
Output: Prompt messages requiring exactly one JSON object:

```json
{
  "eval_input_status": "ready",
  "eval_tool_called": "eval_run",
  "requested_input": { "soul_path": "souls/examples/starter-soul.md", "golden_set": "starter-soul", "max_goldens": 3 },
  "scores": { "passed": 3, "failed": 0, "skipped": 0, "total": 3 },
  "cache_hits": 2,
  "failure_ids": [],
  "out_of_scope_failures": [],
  "handoff_safe": true,
  "blocker_reason": null
}
```

`max_goldens` is a positive integer string only. If the caller supplies a malformed budget such as `"3abc"`, `"0"`, or `"Infinity"`, the prompt must not call `eval_run`; it returns `eval_input_status="blocked"`, `eval_tool_called=null`, `handoff_safe=false`, and a `blocker_reason` naming the malformed input. This prevents a bad quick-check budget from silently turning into `null` or an unintended full golden run.

Do not return prose outside the JSON object. If `eval_input_status` is not `ready`, `eval_run` was not called, its result is unavailable, or any failure remains without a task-specific entry in `out_of_scope_failures`, the prompt requires `handoff_safe=false` and a `blocker_reason`.

#### `review_runtime_guardrails`

Runtime guardrail selection prompt. Given a planned task and optional network, it chooses the minimum relevant deterministic checks from `state_schema_validate`, `workflow_validate`, `socket_validate`, `network_filter`, `persona_check`, `hallucination_check`, `tool_call_accuracy_check`, `action_format_check`, `receipt_replayability_check`, `economic_action_boundary_check`, and `obs_report`, then requires exactly one JSON object so callers can branch on the selected checks instead of parsing prose.

Input: `task`, `network?`
Output: Prompt messages. Return exactly one JSON object:

```json
{
  "task_summary": "one sentence",
  "minimum_checks": [
    {
      "tool": "socket_validate",
      "why_needed": "handoff data crosses workflow steps and missing keys would break execution",
      "input": {
        "initial_keys": ["url"],
        "steps": [
          {
            "name": "fetch",
            "output_schema": { "properties": { "html": { "type": "string" } } }
          },
          {
            "name": "summarize",
            "input_schema": { "required": ["html", "canonical_url"] }
          }
        ]
      },
      "blocks_when": "valid=false or error_count>0"
    }
  ],
  "execution_allowed": false,
  "guardrail_results": [
    {
      "tool": "socket_validate",
      "called": true,
      "passed": false,
      "result_summary": "valid=false; missing canonical_url handoff key",
      "receipt_path": null
    }
  ],
  "block_execution_if": ["any selected check returns its blocks_when condition"],
  "unresolved_inputs": ["canonical_url is not produced by an earlier step"],
  "skipped_checks": [
    { "tool": "network_filter", "reason": "task has no network-scoped tool dispatch" }
  ],
  "blocker_reason": "socket_validate failed because canonical_url is never produced"
}
```

For an economic trace, the selected check must be concrete rather than implied by the task wording. For example, a planned Base swap should produce a branchable check like this before any live call:

```json
{
  "tool": "economic_action_boundary_check",
  "why_needed": "the trace must prove the spend cap, payment authorization, live swap, and durable receipt occurred in order",
  "input": {
    "trace_events": "exact trace or receipt path",
    "economic_tools": ["swap"],
    "payment_tools": ["payment_authorize"],
    "receipt_tools": ["receipt_write"],
    "required_cap_fields": ["spend_cap", "payer", "idempotency_key"]
  },
  "blocks_when": "missing_cap_tools.length>0 or payment_after_action_tools.length>0 or receipt_after_response_tools.length>0"
}
```

Keep `execution_allowed=false` until that check has been called and its `guardrail_results` entry has `called=true`, `passed=true`, and a durable `receipt_path`; a prose statement that a swap was capped or paid is not evidence. This example is intentionally a planning receipt, not permission to execute a live swap.

Do not return prose outside the JSON object. If no deterministic check is needed, return `minimum_checks: []` and explain every skipped check in `skipped_checks`. Populate `guardrail_results` for every selected check before setting `execution_allowed=true`; if a selected check was not called, returned no result, lacks a durable receipt for live-money/write/social/external-API execution, or returned its `blocks_when` condition, keep `execution_allowed=false` and name the blocker in `unresolved_inputs` or `block_execution_if`. Select `action_format_check` whenever the next step depends on parseable JSON/code/text or a soul-declared `action_format`; select `receipt_replayability_check` before reporting paid, on-chain, or other economic actions as complete or replayable; select `economic_action_boundary_check` before trusting a paid, on-chain, swap, registration, purchase, or other tool-spend trace to prove caps, payment authorization, live side effects, and durable receipts happened in that order. Set `execution_allowed=false` when any required check cannot be given exact inputs, the task has irreversible side effects, a network-scoped dispatch has no network, any selected check would block, or `blocker_reason` is still null. Silence is not permission to execute.

---

## MCP Elicitation and Repair Flows

MCP elicitation is the interactive repair boundary, not a general-purpose secret intake path. The current protocol shape is a server request named `elicitation/create` with a human-facing message and `requestedSchema`. A compliant client may answer with action `accept`, `decline`, or `cancel`. SoulForge adapters that translate failed tool calls into repair prompts must preserve that action as structured state instead of collapsing it into prose.

Use elicitation only when all of these are true:

- the client advertised elicitation capability for the current request;
- the missing values are non-secret primitives such as enum choices, short text labels, bounded numbers, dates, or confirmation booleans;
- the server can express the request with `requestedSchema` and can continue safely after `decline` or `cancel`;
- no payment, OAuth credential, wallet signature, API key, seed phrase, raw token, or other secret would be typed into the model-visible conversation.

When a repair needs a secret, OAuth grant, payment authorization, wallet signing action, or external policy approval, return URL mode instead of form mode. URL mode returns an `InputRequiredResult`-style handoff object with a stable request id, destination URL, expected callback or receipt shape, expiry, and safe display text. It must not include raw tokens, raw authorization codes, private keys, payment signatures, or bearer credentials.

Recommended repair envelope:

```json
{
  "status": "input-required",
  "mode": "form | url",
  "request_id": "repair_01J...",
  "reason": "missing_non_secret_parameter | external_authorization_required",
  "elicitation": {
    "method": "elicitation/create",
    "requestedSchema": { "type": "object", "properties": {} },
    "allowed_actions": ["accept", "decline", "cancel"]
  },
  "url_handoff": {
    "url": "https://example.com/authorize-or-pay",
    "expires_at": "2026-10-14T10:00:00.000Z",
    "receipt_required": true
  },
  "resume_contract": {
    "on_accept": "validate schema, then retry exactly once",
    "on_decline": "return declined without side effects",
    "on_cancel": "return cancelled without side effects"
  }
}
```

Decline and cancel are terminal for the current side-effect attempt. Do not infer approval from silence, partial form data, a closed browser tab, or a previously completed payment. A resumed call must bind the `request_id` to the original failed operation, validate the accepted form data against `requestedSchema`, and emit a receipt before retrying. For payment, OAuth, or wallet flows, retry only after the external URL flow returns the declared receipt shape.

Elicitation responses and `InputRequiredResult` handoffs are request-state artifacts. Do not attach `cacheScope` hints to them and do not serve them from caller-invariant caches.

---

## Security Model

**Default transport: stdio-only.** The reference server is meant to be launched by an MCP client with:

```json
{
  "mcpServers": {
    "soulforge": {
      "command": "npx",
      "args": ["tsx", "endpoints/examples/soulforge-mcp-server/server.ts"],
      "cwd": "/path/to/soulforge"
    }
  }
}
```

Do **not** expect `localhost:PORT` to answer unless a future HTTP transport is added. The checked-in reference implementation connects `StdioServerTransport`; curl/browser smoke tests against a port are the wrong verification path.

**Default permissions: read-only tools are open locally.** `soul_state`, `memory_recall`, `eval_run`, and all resources require no auth in local stdio mode.

**Filesystem roots are explicit.** `SOULFORGE_MCP_ROOTS` is a comma-separated allowlist for path-taking handlers and the `soulforge://roots` discovery resource. If unset, the repo root is the default advertised root. Handlers that read files must resolve through this list and fail closed on traversal or arbitrary absolute paths.

**Memory writes require caller authorization when an allowlist is configured.** Set `SOULFORGE_ALLOWED_CALLERS="orchestrator-agent,0xYourWalletAddress"`; then `memory_write.caller_id` must match one entry. If you adapt the server to read `allowed_callers` from soul frontmatter, preserve the same rule: no match = hard rejection, not silent failure.

**Remote deployment:** add an explicit network transport and put auth at that deployment boundary. The reusable boundary is `endpoints/src/mcp-http-auth.ts`: use `verifyMcpHttpAuth({ mode: "loopback-only" })` for local HTTP bridges, or `verifyMcpHttpAuth({ mode: "bearer" })` with hashed API-key credentials for remote callers. Failed bearer requests return `401` plus `WWW-Authenticate`; non-loopback local-mode requests return `403`. Serve `buildMcpProtectedResourceMetadata()` at `/.well-known/oauth-protected-resource` when exposing bearer auth so MCP clients can discover the protected resource contract. The stdio reference server has no OAuth handler; if a remote HTTP adapter puts an OAuth proxy in front, run `verifyMcpOAuthProxyCallback()` before minting any MCP credential. That helper requires HTTPS, exact registered redirect matching, exact state, authorization-code presence, and no token passthrough in query or fragment; its safe receipt records a state hash and code presence only.

---

## Connection Liveness

MCP liveness is a protocol check, not a port check. For the checked-in stdio server, the consumer smoke path is: start the server through an MCP client, complete `initialize`, then call the SDK client's `ping()` method. A successful ping proves the JSON-RPC transport is alive and request/response routing works; it does not prove any SoulForge tool, resource, or eval handler is healthy.

## MCP 2026-07-28 Compatibility Notes

The reference server stays stdio-first, but client adapters should preserve the 2026-07-28 MCP compatibility seams so the same handlers can be exported through future HTTP transports without rewriting discovery or cache behavior.

- Treat the negotiated protocol as data. Record the accepted MCP protocol version in `_meta.protocolVersion` on initialize receipts and mirror the value in HTTP adapters with the `MCP-Protocol-Version` request/response header. Do not infer compatibility from package version alone.
- Expose `server/discover` from any network adapter that fronts this server. Its result should include server identity, supported protocol versions, transport names, auth boundary, root policy, and cache policy. For stdio-only launches, the equivalent discovery object can be returned as a read-only resource before remote HTTP exists.
- If a client requests an unsupported protocol version, fail with `UnsupportedProtocolVersionError`. Do not silently downgrade and do not continue with an unversioned handler path.
- Cache hints are advisory and per surface. Return `ttlMs` and `cacheScope` on list/read discovery responses only when the value is safe for the caller to reuse. Recommended scopes are `public` for static tool, soul, root, and capability indexes that are identical for every caller, and `private` for caller-bound views such as negotiated roots, authorization state, memory, eval, observability, paid, or policy-sensitive reads. Do not emit cache hints for `input-required` responses, request-state handoffs, payment challenges, or anything whose correctness depends on the current caller/session.
- Progress and cancellation remain absent until request-scoped abort wiring exists. Do not document a long-running MCP process as cancellable merely because the underlying Node process can be killed.

Use this claim boundary:

| Probe | Proves | Does not prove |
|---|---|---|
| `client.ping()` after `initialize` | connection liveness and request routing | tool availability, resource freshness, eval correctness, or payment/auth behavior |
| `tools/list` plus one read-only call such as `soul_state` | handler registration and one handler path | long-running handler progress or cancellation semantics |
| `resources/list` plus one `resources/read` | resource registry and read path | memory freshness or full filesystem coverage |

Do not document `curl localhost:<port>` as a liveness check for this server while `StdioServerTransport` is the only checked-in transport. If an HTTP bridge is added later, keep `ping()` as the protocol-level liveness probe and add separate auth, Origin, session, and protected-resource metadata checks for that bridge.

Long-running handlers should expose progress and cancellation only after the implementation has request-scoped abort wiring and a verified client smoke. Until then, state the absence explicitly instead of implying that a non-exited process is alive or cancellable.

---

## Reference Implementation

```
endpoints/examples/soulforge-mcp-server/
├── README.md                   ← setup + usage
├── server.ts                   ← stdio MCP server entrypoint
├── handlers/
│   ├── roots.ts                ← filesystem-root discovery + fail-closed path resolver
│   ├── soul.ts                 ← soul_state, raw soul resources, intro prompt
│   ├── memory.ts               ← memory_recall, memory_write, recent memory resource
│   ├── eval.ts                 ← eval_run
│   ├── state-schema.ts         ← state_schema_validate
│   ├── workflow.ts             ← workflow_validate
│   ├── socket-validate.ts      ← socket_validate
│   ├── network-filter.ts       ← network_filter
│   ├── tool-call-accuracy.ts   ← tool_call_accuracy_check
│   ├── persona.ts              ← persona_check
│   ├── hallucination.ts        ← hallucination_check
│   ├── receipt-replayability.ts ← receipt_replayability_check
│   ├── economic-action-boundary.ts ← economic_action_boundary_check
│   ├── action-format.ts        ← action_format_check
│   ├── observability.ts        ← obs_report
│   ├── tool-index.ts           ← soulforge://tools resources
│   ├── eval-scorer-index.ts    ← soulforge://eval/scorers resources
│   ├── observability-index.ts  ← soulforge://observability/modules resources
│   └── memory-index.ts         ← soulforge://memory/modules resources
└── __tests__/
    └── handlers.test.ts        ← unit coverage for exposed handlers/resources
```

Server uses [`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol/typescript-sdk). No SoulForge-specific runtime dependency. Copy the folder to any project and it works. Treat this tree as a behavioral receipt: if a handler is added, removed, or renamed, update this list in the same commit and verify the docs against the checked-in handler files.

---

## Versioning

Soul versions, memory schema versions, and eval golden set versions are tracked independently. The MCP server version tracks the server spec only. Breaking changes (removed tools, changed input schemas) increment the major version and are announced in `CHANGELOG.md`.

---

## Out of Scope

- Agent-to-agent message passing (use Net Protocol / botchan)
- Real-time event streaming (use observability JSONL + a watcher)
- Cross-chain identity (Base-native only, per Soulforge v2 scope)
- Auth management (deploy-layer concern, not MCP server concern)
