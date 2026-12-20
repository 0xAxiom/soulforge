<p align="center">
  <strong>SoulForge</strong>
</p>

<p align="center">
  <em>An AI-native agent engineering substrate for building observable, replayable, Base-native agents.</em>
</p>

---

## What this is

SoulForge is a production-conscious repository architecture for AI-assisted agent engineering. Its primary interface is not a framework import or a scaffold command. Its primary interface is a cloned repo plus a natural-language instruction to a coding agent:

> "Claude, build me a Base-native research agent with memory and x402 payments."

> "Codex, create a long-horizon monitoring agent with Bankr integration and evals."

The repository itself is part of the product. Its folders, contracts, examples, evals, observability, and `.ai/` guidance are arranged so Claude, Codex, Cursor, OpenAI agents, and local coding agents can navigate the system quickly and create high-quality agents with fewer architectural mistakes.

The thesis:

> primitives + working examples > framework lock-in

SoulForge is not a runtime. It is not a template CLI dressed up as a product. The repo provides copyable primitives, typed reference implementations, runnable examples, eval harnesses, observability, memory, and machine-readable guidance that make AI-generated agents dramatically more reliable and production-grade.

---

## Design principles

**Agents should be easy to create, hard to create incorrectly.** The repo gives AI systems deterministic structure, strong contracts, naming conventions, eval expectations, and observability requirements so natural-language requests land as coherent implementations.

**The repository structure is product surface.** `.ai/`, `docs/`, examples, contracts, tests, and naming conventions are designed as a navigation system for autonomous coding agents.

**Primitives over frameworks.** SoulForge produces copyable infrastructure, not a package that every agent must import.

**Human-readable souls.** Souls stay markdown-first. Schema validates structure, but humans remain the primary authors.

**Provider-agnostic policy.** Souls do not encode OpenAI, Anthropic, Gemini, local model, or hosted-tool assumptions. Examples can pin providers. Primitives should not.

**Economic actions must be observable.** If agents can move money, execution must be replayable, actions must emit telemetry, receipts must persist, limits must be enforceable, and approvals must be explicit.

---

## Build Your First Agent With an AI Coding Agent

```bash
git clone https://github.com/0xAxiom/soulforge.git
cd soulforge
npm install
```

Then ask your coding agent:

```text
Build a Base-native research agent with memory, x402 payments, eval goldens, and JSONL observability.
```

The agent should read:

1. `README.md`
2. `CLAUDE.md`
3. `docs/ARCHITECTURE.md`
4. `.ai/repo-map.json`
5. `.ai/task-routing.md`
6. the nearest module README for each primitive it touches

The implementation should produce a standalone agent or reference example with this shape:

| File | Purpose |
| --- | --- |
| `soul.md` | Human-readable behavior, scope, and refusal policy |
| `src/contracts.ts` | Zod input/output schemas |
| `src/tools.ts` | Isolated tool wiring |
| `src/memory.ts` | Local memory lifecycle |
| `src/endpoint.ts` | Request handler composition |
| `src/observability.ts` | JSONL trace sink |
| `src/eval.ts` | Local replay runner |
| `eval/goldens/` | Golden cases, including refusal cases |
| `.env.example` | Runtime knobs and safe defaults |

The scaffold command is a supporting accelerator when the coding agent wants a known-good starting point:

```bash
# Run the checked-in generator directly; this repo is private and is not an npx package.
node generator/cli.mjs new base-research --template research-agent
node generator/cli.mjs new paid-agent --template x402-paid-agent
node generator/cli.mjs new dry-run-trader --template trading-agent
```

For a disposable end-to-end scaffold check, use `npm run scaffold:smoke`; it generates under `.tmp/scaffold/`, installs the generated project, and runs its typecheck and tests.

Generated projects are examples of the expected structure. They are not the core product and they are not a runtime dependency.

---

## Repository Layout

```text
soulforge/
├── .ai/                      machine-readable guidance for coding agents
├── CLAUDE.md                 operating contract for AI contributors
├── docs/                     architecture and release docs
├── generator/                optional scaffold accelerator and template examples
├── souls/                    markdown souls, schema, validator
├── tools/                    optional typed capability modules
├── endpoints/                endpoint templates and working demos
├── memory/                   short-term, long-term, recall, reflect
├── eval/                     traces, goldens, score, diff, cache, trajectory export
├── observability/            JSONL cost, latency, error, receipt events
└── research/                 implementation research notes
```

The implementation folders are peers. No primitive secretly owns the others.

---

## Operational Modules

| Module | Status | Verification |
| --- | --- | --- |
| `souls/` | Schema, examples, validate CLI | `npm run validate-souls` |
| `memory/` | Local-first memory contracts: model-context compilation from rich app messages to lean prompt messages, labeled in-context memory blocks, non-blocking write queue receipts, Map KV, explicit self-edit receipts, deterministic promotion planning, SQLite long-term, composite recall scoring with ranking diagnostics and budgeted recall-to-prompt context rendering, git-trackable memory snapshots and snapshot diffs, side-effect-free retention pruning plans, procedural memory document parsing, reflection, session resume with shared-state write receipts, lineage chains, and budgeted resume-context rendering, typed state-schema snapshot/patch validation, telemetry | `npm run test -- memory` |
| `eval/` | JSONL traces, goldens, scoring, diff, cache, deterministic scorers, concurrent async golden execution, typed state-schema runtime validation and write-coverage checks, receipt replayability checks for economic-action traces, economic-action boundary checks for cap/payment/receipt ordering before live side effects, side-effect completion checks for persistence/telemetry before response, response-finalization coverage checks for hash-backed required-effect receipts, MCP Sampling boundary checks for bounded non-authoritative legacy sampling traces, MCP resource-discovery coverage checks for stable primitive URIs and replayable read receipts, trace-integrity checks for replayable span/receipt/correlation telemetry, endpoint idempotency-boundary checks for replay/no-duplicate side effects, endpoint rate-limit boundary checks, context-budget checks for model-context/prompt construction, tool-latency-budget checks for measured per-tool and aggregate latency, telemetry-kind coverage checks for required observability event kinds per trace/session/turn, processor-export coverage checks for replayable observability sink fan-out receipts, schema-retry checks for typed-output validation retry receipts before response, guardrail-coverage checks for required safety receipts and block reasons, availability-SLO checks for request success-rate and latency budgets, model-fallback coverage checks for source→target failover receipts and recovery, coordination-mode coverage checks that named multi-agent patterns are declared before dispatch, socket-validation coverage checks for build-time workflow handoff key and issue evidence, receipt-latency checks that prove replay receipts precede responses inside budgets, trace-redaction checks and sanitization for replay/export safety, prompt-injection boundary checks for untrusted context, summary-only handoff context-filter checks, hallucination grounding over multi-chunk context, A2A-style artifact contract and artifact-handoff checks, persona scope/voice/refusal-boundary checks from both frontmatter and `# Refuses`, batch persona-drift reduction, wallet-profile coverage checks for planner-ready flow/recency/authority caveats, local-tool-manifest coverage checks for context-safe discovery manifests, knowledge-retrieval coverage checks for provenance-bearing retrieved chunks, tool-selection-brief coverage checks for schema readiness and dry-run side-effect defaults, action-format checks, typed assertion metrics, artifact-contract checks, refusal-boundary checks, planning-trace, scratchpad-action alignment, loop-stop token/step-budget checks, step-preparation, state-write coverage checks, type-declared event-routing coverage checks for schemas/handlers/terminal events, expected tool-call coverage checks, tool-call trace extraction with optional expected sequence scoring, tool-call execution-policy checks for allow/deny/dry-run/live receipt boundaries, and ShareGPT trajectory export | `npm run eval -- run --soul souls/examples/starter-soul.md` |
| `observability/` | JSONL sink plus pluggable sink processors, cost ledger, cost attribution, cost trend current-vs-previous window reporting, cost anomaly detection, cost-per-success reporting, receipt-latency audits, availability SLO/error-budget reporting, error-budget burn-rate paging/watch reports, model usage, prompt-cache efficiency, token-pressure, output-efficiency reports, model I/O ratio reports, model stop-reason reports, model fallback routing reports with source→target route grouping, recovery rates, and average fallback costs, model policy audits for allowed/denied models and required providers, subagent model routing budget audits, context-compaction checkpoint boundary audits, handoff quality reports for specialist delegation, per-turn cost tracking, session health scoring, expected tool-call coverage, per-tool latency budget audits, telemetry-kind coverage, throughput dashboard, idle-gap audit, budget guard, burn-rate forecast, receipt completeness audit, retry-storm detection, heartbeat freshness audit, trace timeline/sequence/critical-path/integrity/span-hierarchy audits with duplicate receipt-ID and orphan span detection, latency histogram/dashboard/regression detector, error grouping/dashboard | `npm run test -- observability` |
| `tools/tool-planner/` | Plan-first tool execution with speculative-call refusal, per-turn loop limits, synthesis framing, and replayable planned-call receipts | `npx tsx tools/tool-planner/examples/basic-plan.ts` |
| `endpoints/src/agentic-loop.ts` | Endpoint-side request → tool calls → resume loop with structured validation, max-iteration receipts, and no framework runtime | `npm run test -- endpoints/src/agentic-loop.test.ts` |
| `tools/codeact-planner/` | Compiles deterministic dependent tool sequences into one replayable CodeAct-style program with graph validation and dry-run side-effect guards | `npx tsx tools/codeact-planner/examples/demo.ts` |
| `tools/bankr/` | Dry-run-first Bankr adapter with receipts, guardrails, and read-only mindshare target ranking | `npm run test -- tools/bankr` |
| `tools/capability-matrix/` | Network-aware capability matrix that filters tool descriptors by target chain, side-effect class, schema readiness, and explicit wallet boundary before dispatch | `npx tsx tools/capability-matrix/examples/demo.ts` |
| `tools/workflow-checkpointer/` | Persistent JSONL step checkpoints for deterministic pipelines — write, resume, validate sequence, and skip already-completed pending writes | `npx tsx tools/workflow-checkpointer/examples/demo.ts` |
| `tools/workflow-runner/` | Deterministic multi-step workflow runtime with checkpoint-based resume | `npm run test -- tools/workflow-runner` |
| `tools/workflow-validator/` | Build-time validation for WorkflowDefinitions — catches wiring errors before execution | `npm run test -- tools/workflow-validator` |
| `tools/workflow-manifest/` | Data-only manifests for WorkflowDefinitions with step implementation hashes, event sockets, stable JSON export, and breaking-change diffs | `npx tsx tools/workflow-manifest/examples/demo.ts` |
| `tools/socket-validator/` | Build-time workflow socket validation — catches malformed declarations, missing handoff keys, simple type mismatches, and enum/const literal contract mismatches before execution | `npx tsx tools/socket-validator/examples/demo.ts` |
| `tools/state-schema-validator/` | Soul `state_schema` parsing, runtime state validation, first-level inline shape checks, write-coverage diagnostics, and conservative schema-evolution compatibility checks | `npm run test -- tools/state-schema-validator` |
| `tools/approval-gate/` | Human-in-the-loop gate graph validation, explicit approve/reject/revise pauses, and silence-inference refusal for irreversible workflows | `npm run test -- tools/approval-gate` |
| `tools/execution-filter/` | Before/after tool-call intercept runner with compiled soul `pre_execution_checks` / `post_execution_checks`, safety checks, observability events, and eval-facing tool traces | `npm run test -- tools/execution-filter` |
| `tools/trust-boundary-labeler/` | Labels trusted/derived/untrusted context, renders quoted context blocks, and validates untrusted content stays out of system/developer control sections | `npm run test -- tools/trust-boundary-labeler` |
| `tools/production-evaluator/` | In-production post-response evaluators: extract facts and quality signals from live turns, with canonical per-turn and partial-failure receipts | `npm run test -- tools/production-evaluator` |
| `tools/event-dispatcher/` | Typed pub-sub event dispatcher with idempotent publish receipts and side-effect-free subscriber delivery planning | `npx tsx tools/event-dispatcher/examples/publish-document-extracted.ts` |
| `tools/event-routing-graph/` | Type-declared multi-soul routing graph with shared event schema registry validation | `npm run test -- event-routing-graph` |
| `tools/a2a-task-lifecycle/` | Deterministic A2A task transition and structured artifact validation before endpoint state writes | `npx tsx tools/a2a-task-lifecycle/examples/demo.ts` |
| `tools/tool-registry/` | ERC-8257 Agent Tool Registry — scan, lookup, validate, and plan on-chain tool registration (Base + Ethereum) | `npx tsx tools/tool-registry/examples/demo.ts` |
| `tools/voice-gate/` | VoiceOS-style public text gate: locked fact preservation, integrity checks, voice eval, authority handoff, and exact-text receipts | `npx tsx tools/voice-gate/examples/demo.ts` |
| `tools/registry-scanner/` | ERC-8257 agent self-discovery with access checks, manifest fetches, task-focused tool briefs, typed pre-invocation plans, JSON-schema-lite input preflight (including nested object and array-item checks), and redacted invocation receipts before endpoint execution | `npx tsx tools/registry-scanner/examples/static-brief.ts` |
| `tools/normie-persona/` | Generates a typed `PersonaProfile`, stable routing tags, CrewAI-compatible role/goal/backstory `crew_brief`, and ready-to-use `persona_prompt` from a soul file and optional NFT traits | `npx tsx tools/normie-persona/examples/demo.ts` |
| `tools/soul-signature/` | Parses explicit soul `# Signature` input/output tables and validates exact payload keys and primitive types with stable contract IDs | `npx tsx tools/soul-signature/examples/demo.ts` |
| `tools/worker-contract-validator/` | Validates specialist/worker soul `# Signature` tables before orchestrator dispatch, including task correlation fields, duplicate contract fields, and candidate dispatch payload shape/type checks | `npx tsx tools/worker-contract-validator/examples/demo.ts` |
| `tools/wallet-profiler/` | Summarizes EVM account state, normalized transaction history, sampled flow direction, activity freshness, top counterparties, planner-facing behavior tags, and signing/outbound authority caveats into an agent-digestible wallet profile | `npx tsx tools/wallet-profiler/examples/demo.ts` |
| `tools/fanout-runner/` | Parallel context-isolated specialist fan-out with pre-dispatch briefing hygiene checks that reject raw parent-history leaks | `npx tsx tools/fanout-runner/examples/code-review-fanout.ts` |
| `tools/handoff-router/` | Route-and-handoff triage primitive with entry guardrails, structured specialist briefings, and Agno-style route pass-through responses | `npx tsx tools/handoff-router/examples/demo.ts` |
| `tools/endpoint-tool/` | Wraps a full HTTP endpoint as one callable typed tool with redacted dry-run request planning for approval/eval before live fetch | `npx tsx tools/endpoint-tool/examples/basic.ts` |
| `tools/response-finalizer/` | Pre-response side-effect completion guard that blocks returns until required payment, memory, webhook, or observability receipts are completed and fresh | `npx tsx tools/response-finalizer/examples/demo.ts` |
| `tools/receipt-reconciler/` | Fail-closed pairing audit for tool actions and receipts, including missing, orphaned, duplicate, and conflicting receipt IDs | `npx tsx tools/receipt-reconciler/examples/basic.ts` |
| `tools/knowledge-retriever/` | Deterministic retrieval over curated corpus documents, separate from session/user memory | `npx tsx tools/knowledge-retriever/examples/demo.ts` |
| `tools/local-tool-manifest/` | Convention-over-configuration local tool manifests with fail-closed descriptor validation, stable manifest IDs, and context-safe tool selection | `npx tsx tools/local-tool-manifest/examples/demo.ts` |
| `tools/network-capability-filter/` | Network-scoped tool gating — canonical EVM network metadata and alias normalization for Base, Base Sepolia, and Robinhood Chain Testnet | `npx tsx tools/network-capability-filter/examples/bankr-filter.ts` |
| `tools/wallet-boundary/` | Explicit typed wallet execution boundary with network validation, dry-run default, and execution receipts | `npx tsx tools/wallet-boundary/examples/demo.ts` |
| `tools/tool-taxonomy/` | Deterministic domain bucketing for growing tool libraries with side-effect classes, context labels, and fail-closed network/schema readiness checks | `npx tsx tools/tool-taxonomy/examples/demo.ts` |
| `tools/provider-context/` | Read-only Provider context injection before model calls — static instruction rendering plus dynamic time, channel, relationship data, feature flags, and eval coverage for static/dynamic prompt separation without tool side effects | `npx tsx tools/provider-context/examples/demo.ts` |
| `tools/planning-contract/` | Compiles soul `planning` frontmatter into deterministic GOAP/scratchpad, explicit-schema, or interval planning directives, plus replayable `<scratch_pad>` action plans tied to named subgoals before tool dispatch | `npx tsx tools/planning-contract/examples/scratchpad-plan.ts` |
| `generator/` | Optional scaffold accelerator and six structure examples | `npm run scaffold:smoke` |
| `endpoints/` | Endpoint contracts, startup readiness checks for manifests/credentials/tools, output-validation retry boundary for schema-shaped provider responses, endpoint workflow shape planner for sequential/parallel/loop handler design, A2A contracts + replay-stable task artifact helpers + Agent Card discovery + handler boundaries, endpoint-as-tool adapter, webhook verifier + receiver dispatcher, API-key verifier, idempotency boundary, rate-limit boundary, x402 receipt verifier, MCP HTTP auth boundary, MCP soul/tool/eval-scorer/observability/memory/endpoint/research primitive discovery resources, MCP action-format/persona/hallucination/tool-call/tool-call-policy/receipt/economic-action guardrail checks, x402 template, URL inspector examples | `npm run test -- endpoints` |
| `endpoints/examples/personal-ops/` | Full-lifecycle personal assistant: plan, discover, execute, evaluate, remember | `npm run test -- endpoints/examples/personal-ops` |
| `endpoints/examples/x402-gated-agent/` | Copyable x402-paid handler with payment verification, idempotency replay, payer rate limits, and safe receipts | `npm run test -- endpoints/examples/x402-gated-agent` |

Quality gates:

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run validate-souls
```

---

## Architecture Invariants

Never:

- add hidden runtimes
- bypass eval
- bypass observability
- use unstructured tool outputs
- hardcode providers into souls
- create giant god-agents
- skip replayability
- skip idempotency for financial actions

Always:

- use structured outputs
- emit telemetry
- create eval goldens
- keep tools isolated
- keep primitives composable
- preserve local-first operability
- document env vars and failure behavior

---

## How AI Coding Agents Should Work Here

When modifying SoulForge:

1. Read `README.md`.
2. Read `CLAUDE.md`.
3. Read `docs/ARCHITECTURE.md`.
4. Read `.ai/repo-map.json` and the relevant `.ai/*.md` guide.
5. Inspect neighboring modules before adding abstractions.
6. Preserve primitive boundaries.
7. Add tests for code changes.
8. Add eval goldens for agent behavior changes.
9. Add observability for runtime paths.
10. Update docs in the same change.

Before handing work back, emit a concise completion receipt with:

```text
status: complete | blocked
changed_files: <repo-relative paths>
verification: <commands actually run and pass/fail results>
behavior: <one sentence describing the consumer-visible result>
blocker: <concrete failure and next safe action, or null>
```

Never mark work `complete` when required tests, typecheck, or the documented smoke command failed or were not run; never invent output for a skipped command.

Use `.ai/` for machine guidance, examples for local patterns, `generator/` only when a scaffold speeds up implementation, and the primitive folders for real code.

---

## AI-Native Development Flow

```mermaid
flowchart LR
  Dev["Developer"]
  Prompt["Natural-language request<br/>Claude / Codex / Cursor"]
  Guide[".ai guidance<br/>repo-map + task routing"]
  Examples["Examples + patterns<br/>neighboring modules"]
  Soul["Soul<br/>markdown policy"]
  Tools["Tools<br/>typed Zod contracts"]
  Memory["Memory<br/>local state + reflection"]
  Endpoint["Endpoint<br/>HTTP/local interface"]
  Eval["Eval<br/>goldens + replay"]
  Obs["Observability<br/>JSONL traces"]
  Gen["Optional scaffold<br/>soulforge new"]
  Deploy["Deployment<br/>copyable project"]

  Dev --> Prompt --> Guide --> Examples --> Soul --> Tools --> Memory --> Endpoint --> Eval --> Obs --> Deploy
  Guide -. accelerates .-> Gen -. provides structure .-> Soul
  Tools --> Obs
  Endpoint --> Obs
```

---

## Reference Patterns

### Pattern: Memory-backed agent

Use short-term memory for active turn state, SQLite long-term memory for durable records, recall for deterministic retrieval, and reflection for manual session summarization. Include provenance and trace identifiers on persisted records.

### Pattern: Paid x402 endpoint

Validate request input, verify payment, execute the tool, persist a receipt, emit observability, and score the behavior with eval goldens. Never execute the paid tool before payment validation.

### Pattern: Planner/executor split

Planner emits typed tasks. Executor performs bounded tool calls. Planner reviews the result. Eval scores the full trace. Memory stores handoffs and failure escalations.

### Pattern: Economic action

Default to dry-run. Require live flag, spending cap, network allowlist, idempotency key, scoped wallet or sub-account, receipt persistence, and telemetry.

---

## Economic Agents on Base

SoulForge treats Base as first-class agent infrastructure: payment, identity, scoped wallets, spend permissions, receipts, and paid service calls are part of the execution model. The goal is not to make hype-driven trading bots. The goal is to make economic agents inspectable, replayable, and bounded enough for serious software teams to operate.

Base-native agents can compose:

| Capability | SoulForge boundary |
| --- | --- |
| Receive payments | x402 endpoint manifests, Base Pay, and receipt capture |
| Manage scoped wallets | Sub-accounts or task wallets with limited balances |
| Use spend permissions | Explicit allowances, expirations, revocation, and inspection |
| Perform controlled swaps | Typed tool calls, simulation first, dry-run default |
| Execute strategies | Idempotent action keys, spending caps, live-mode gates |
| Persist execution receipts | JSONL receipts that memory, eval, and observability replay |
| Coordinate paid calls | x402 client/server flows with hard spending caps |

Financial actions are never autonomous by default, unlimited, hidden, or unobservable.

> SoulForge treats financial execution like infrastructure operations, not "AI magic."

```mermaid
flowchart LR
  U["User"]
  X["x402 endpoint<br/>payment-gated request"]
  S["Soul<br/>human-authored policy"]
  T["Tool Layer<br/>typed schemas and caps"]
  G{"Economic boundary<br/>dry-run/live flag<br/>spending cap<br/>idempotency key<br/>scoped wallet"}
  B["Bankr tool<br/>portfolio, prices, swaps"]
  Base["Base<br/>USDC, Base Pay, spend permissions"]
  O["Observability<br/>cost, latency, errors, trace ids"]
  E["Eval<br/>replay, score, regression diff"]
  M["Memory<br/>receipts, summaries, recall"]
  R["Receipt persistence<br/>payment proof, job id, tx hash"]

  U --> X --> S --> T --> G --> B --> Base --> R
  R --> O
  R --> E
  R --> M
  O --> E
```

---

## Bankr Integration

`tools/bankr/` is an optional programmable-finance adapter. It exposes typed, dry-run-first primitives for price checks, portfolio reads, swap simulation, guarded live swap submission, and execution receipts.

Guardrails:

- dry-run default
- Base and Base Sepolia allowlist
- explicit `live: true` for execution
- `spendingCapUsd` required for live swaps
- `idempotencyKey` required for live swaps
- no direct sign/submit API exposed
- observability on success and failure

Run:

```bash
npm run test -- tools/bankr
npx tsx tools/bankr/examples/dry-run-swap.ts
```

---

## File Naming Conventions

| Artifact | Convention |
| --- | --- |
| Soul | `souls/examples/<agent-name>-soul.md` or generated `soul.md` |
| Tool module | `tools/<tool-name>/src/index.ts` |
| Tool test | `tools/<tool-name>/src/<tool-name>.test.ts` |
| Endpoint example | `endpoints/examples/<agent-name>/` |
| Eval golden | `eval/goldens/<soul-name>/golden-001.json` |
| Generated golden | `<agent>/eval/goldens/golden-001.json` |
| Telemetry | `~/.soulforge/obs/YYYY-MM-DD.jsonl` |
| Research note | `research/YYYY-MM-DD-topic.md` |

---

## Implementation Contracts

Every primitive documents:

| Contract | Required answer |
| --- | --- |
| Inputs | What schemas or types are accepted? |
| Outputs | What structured object is returned? |
| Side effects | What can be written, called, paid, or posted? |
| Persistence | What survives process exit? |
| Observability | Which events are emitted? |
| Failure behavior | What error shape or refusal path is used? |
| Replay guarantees | What can eval or a human reproduce later? |

AI contributors should not infer these. Add or update the contract when behavior changes.

---

## Agent Quality Checklist

Machine-readable checklist for every generated or reference agent:

- [ ] soul is markdown and validates if placed under `souls/examples/`
- [ ] tools have typed input and output schemas
- [ ] endpoint validates before execution
- [ ] tests cover success and refusal/failure
- [ ] eval goldens include at least one refusal case
- [ ] observability emits trace identifiers
- [ ] memory lifecycle is explicit
- [ ] external calls are mockable
- [ ] economic actions default to dry-run
- [ ] live economic actions require caps and idempotency
- [ ] README includes env docs and verification commands

---

## Why This Repo Works Well With AI Coding Agents

Most repos are difficult for AI because architecture is implicit: inconsistent layout, weak typing, hidden side effects, no evals, poor observability, and unclear ownership boundaries.

SoulForge optimizes for:

- explicit primitives
- deterministic structure
- machine-readable repo maps
- natural-language task routing
- strong TypeScript and Zod contracts
- local-first memory and observability
- replayable evals
- isolated tools
- highly legible examples and optional scaffolds

AI agents should generate understandable systems, not opaque magic stacks.

License: MIT.
