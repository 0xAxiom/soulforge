# soulforge-mcp-server

A reference MCP server that exposes SoulForge primitives to external agents.

> See [`docs/MCP.md`](../../../../docs/MCP.md) for the full spec.

---

## What it exposes

| Kind | Name | Description |
|------|------|-------------|
| Tool | `soul_state` | Parsed frontmatter + markdown body for any soul |
| Tool | `memory_recall` | Deterministic local hash recall from long-term memory; replayable similarity, not semantic-quality retrieval |
| Tool | `memory_write` | Write a record to long-term memory |
| Tool | `eval_run` | Run goldens against a soul, return scores |
| Tool | `state_schema_validate` | Validate runtime state against a soul's declared `state_schema` |
| Tool | `workflow_validate` | Build-time structural validation of a workflow pipeline |
| Tool | `obs_report` | Read a JSONL observability file, return cost/latency/error summary |
| Tool | `persona_check` | Score whether agent output matches soul personality (Voice/Values/Refuses) |
| Tool | `hallucination_check` | Detect hallucination signals in agent output — deterministic, no model required |
| Tool | `tool_call_accuracy_check` | Validate tool invocations against an authorized list |
| Tool | `tool_call_policy_check` | Validate trace events against allowed/denied tools, dry-run/live rules, and receipt-backed side effects |
| Tool | `receipt_replayability_check` | Verify economic actions have matching durable replay receipts |
| Tool | `economic_action_boundary_check` | Verify cap/payment/live-call/receipt ordering for economic traces |
| Tool | `action_format_check` | Validate an output against a soul `action_format` contract or explicit `code`/`json`/`text` expectation |
| Tool | `network_filter` | Partition a tool pool into available/pruned sets for a given network; normalizes Base and Robinhood Chain Testnet aliases (`rh-testnet`, `eip155:46630`) |
| Tool | `socket_validate` | Build-time socket compatibility check across typed workflow steps, including missing keys and simple type mismatches |
| Resource | `soulforge://roots` | JSON index of configured MCP filesystem roots with file URIs and normalized paths |
| Resource | `soulforge://souls` | JSON index of available souls with names, versions, capabilities, refusals, and resource URIs |
| Resource | `soulforge://souls/{name}` | Raw soul markdown by filename |
| Resource | `soulforge://memory/recent?limit=N` | Most recent N memory records |
| Resource | `soulforge://tools` | JSON index of tool primitives with descriptions, runnable examples, verification commands, and README resource URIs |
| Resource | `soulforge://tools/{name}/README.md` | Raw README markdown for a tool primitive |
| Resource | `soulforge://eval/scorers` | JSON index of deterministic eval scorers with source, test, example, and verification metadata |
| Resource | `soulforge://eval/scorers/{name}` | JSON documentation bundle for one eval scorer |
| Resource | `soulforge://observability/modules` | JSON index of observability primitives with source, test, example, and verification metadata |
| Resource | `soulforge://observability/modules/{name}` | JSON documentation bundle for one observability primitive, including README row and exported symbols |
| Resource | `soulforge://memory/modules` | JSON index of memory primitives with source, test, example, and verification metadata |
| Resource | `soulforge://memory/modules/{name}` | JSON documentation bundle for one memory primitive, including README row and exported symbols |
| Resource | `soulforge://endpoints/primitives` | JSON index of endpoint source boundaries, runnable examples, and templates with verification metadata |
| Resource | `soulforge://endpoints/primitives/{name}` | JSON documentation bundle for one endpoint primitive, including README context, exported symbols, and files |
| Resource | `soulforge://research/notes` | JSON index of implementation research notes with extracted “what soulforge can learn” bullets |
| Resource | `soulforge://research/notes/{name}` | JSON documentation bundle for one research note, including raw markdown and extracted build learnings |
| Prompt | `soulforge_intro` | ≤200-word plain-text agent introduction |
| Prompt | `inspect_soul` | Delegation preflight for identity, scope, refusals, voice, and state contract |
| Prompt | `run_eval_before_handoff` | Bounded eval checklist before trusting or handing work to a soul |
| Prompt | `review_runtime_guardrails` | Selects deterministic guardrail tools and block conditions before execution |

### Repair-flow helper

`handlers/repair.ts` provides a small, side-effect-free contract for failed tool calls that need input: form mode requires advertised elicitation capability and is reserved for non-secret primitives; URL mode requires HTTPS for OAuth, payment, wallet, or other external authorization. `resolveRepairAction()` keeps `decline` and `cancel` terminal (`retry: false`) instead of inferring approval from silence.

---

## Quick start

```bash
# From the soulforge repo root
npm install
npx tsx endpoints/examples/soulforge-mcp-server/server.ts
```

The server listens on **stdio** by default — paste it into an MCP client config:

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

---

## Environment variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `SOULFORGE_MEMORY_DIR` | `~/.soulforge/mcp` | Where SQLite memory files are stored |
| `SOULFORGE_ALLOWED_CALLERS` | *(empty — open writes)* | Comma-separated list of caller IDs allowed to call `memory_write`. Empty = open. |
| `SOULFORGE_OBS_DIR` | `~/.soulforge/obs` | Where JSONL observability files are read by `obs_report`. |
| `SOULFORGE_MCP_ROOTS` | repo root | Comma-separated filesystem roots exposed through `soulforge://roots`. Path-taking handlers fail closed outside these roots. |

---

## Security

- `soul_state`, `memory_recall`, `eval_run`, and all resources are **read-only and open** — no auth required for local use.
- `soulforge://souls` is the discovery entrypoint. Clients can list souls first, then fetch one raw soul via `soulforge://souls/{name}`.
- `soulforge://roots` exposes the filesystem roots the server is allowed to read. Path-taking handlers resolve through those roots and reject traversal or arbitrary absolute paths.
- `soulforge://tools` is the tool primitive discovery entrypoint. Clients can inspect examples and verification commands before fetching raw docs via `soulforge://tools/{name}/README.md`.
- `soulforge://eval/scorers` is the eval scorer discovery entrypoint. Clients can inspect deterministic scoring primitives, their source/test/example files, and one-scorer documentation bundles before selecting a metric.
- `soulforge://observability/modules` is the telemetry primitive discovery entrypoint. Clients can inspect available audit/dashboard modules, exact verification commands, and exported API symbols before choosing what to run against JSONL traces.
- `soulforge://memory/modules` is the memory primitive discovery entrypoint. Clients can inspect persistence, recall, context, snapshot, and state modules with exact source/test/example paths before wiring agent state.
- `soulforge://endpoints/primitives` is the endpoint primitive discovery entrypoint. Clients can choose source boundaries, runnable examples, and copyable templates with exact tests/commands before wiring an HTTP or local service surface.
- `soulforge://research/notes` is the implementation-research discovery entrypoint. Clients can inspect prior framework notes and their extracted “what soulforge can learn” bullets before selecting a build target, without grepping the repo.
- `tool_call_policy_check` is the MCP-safe runtime form of the tool-call policy scorer; call it on traces before trusting an agent to have stayed inside its tool allowlist, dry-run requirements, live-call allowlist, and receipt-backed side-effect boundary.
- `receipt_replayability_check` is the MCP-safe runtime form of the receipt replayability scorer; call it on economic-action traces before reporting paid or on-chain execution as replayable.
- `economic_action_boundary_check` is the MCP-safe runtime form of the economic-action boundary scorer; call it before trusting a paid/on-chain trace to prove cap checks, payment authorization, live side effects, and receipts happened in order.
- `action_format_check` is the MCP-safe runtime form of the action-format scorer; call it before trusting a model output that must be machine-readable JSON/code or soul-declared text.
- `memory_write` checks `SOULFORGE_ALLOWED_CALLERS` (or the soul's `allowed_callers` field if you integrate it). Empty = any local stdio caller can write, so set an allowlist before exposing a bridge.
- The checked-in server binds to **stdio only** — not a network socket. Do not verify it with `curl localhost:<port>` unless you have added a separate HTTP bridge.
- Remote or browser-accessible bridges must put auth at the transport boundary before any MCP handler runs: use the reusable `endpoints/src/mcp-http-auth.ts` loopback or bearer mode, publish protected-resource metadata for bearer deployments, and fail closed on missing/invalid auth instead of passing unauthenticated calls through to this stdio server.

---

## Verification

```bash
npm run test -- soulforge-mcp-server
npm run typecheck
```

---

## Structure

```
soulforge-mcp-server/
├── README.md               ← this file
├── server.ts               ← MCP server entrypoint
├── handlers/
│   ├── roots.ts            ← soulforge://roots + root-aware path resolver
│   ├── soul.ts             ← soul_state, soulIntro, rawSoul, listSouls, soulIndex
│   ├── memory.ts           ← memory_recall, memory_write, recentMemory
│   ├── eval.ts             ← eval_run
│   ├── state-schema.ts     ← state_schema_validate
│   ├── tool-index.ts       ← soulforge://tools index + tool README resources
│   ├── eval-scorer-index.ts ← soulforge://eval/scorers index + scorer doc bundles
│   ├── observability-index.ts ← soulforge://observability/modules index + module doc bundles
│   ├── memory-index.ts     ← soulforge://memory/modules index + module doc bundles
│   ├── endpoint-index.ts   ← soulforge://endpoints/primitives index + endpoint doc bundles
│   ├── research-index.ts   ← soulforge://research/notes index + research note doc bundles
│   ├── workflow.ts         ← workflow_validate
│   ├── observability.ts    ← obs_report
│   ├── socket-validate.ts  ← socket_validate
│   ├── network-filter.ts   ← network_filter
│   ├── persona.ts          ← persona_check
│   ├── hallucination.ts    ← hallucination_check
│   ├── tool-call-accuracy.ts ← tool_call_accuracy_check
│   ├── tool-call-policy.ts ← tool_call_policy_check
│   ├── receipt-replayability.ts ← receipt_replayability_check
│   ├── economic-action-boundary.ts ← economic_action_boundary_check
│   └── action-format.ts    ← action_format_check
└── __tests__/
    └── handlers.test.ts    ← unit tests for all handlers
```
