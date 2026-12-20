# SoulForge Architecture

SoulForge is an AI-native agent engineering substrate. Its primary user experience is a developer giving a natural-language instruction to Claude, Codex, Cursor, an OpenAI agent, or another coding system inside this repo. The architecture exists to make that agent successful: quick navigation, explicit contracts, predictable file placement, eval-backed development, observable execution, and replayable workflows.

SoulForge is not centered on a CLI or framework runtime. The generator is a supporting accelerator. The repository structure is the product surface.

## Layers

```text
AI guidance     -> .ai/
optional scaffold -> generator/
agent policy    -> souls/
capabilities    -> tools/
interfaces      -> endpoints/
state           -> memory/
verification    -> eval/
telemetry       -> observability/
research        -> research/
```

Implementation belongs in the primitive folders. `.ai/` is the machine-readable navigation layer. `generator/` is an optional source of known-good starting structures and smoke-tested examples. Neither orchestrates agents at runtime.

## Composition

```mermaid
flowchart LR
  Dev["Developer"]
  Prompt["Natural-language instruction<br/>Claude / Codex / Cursor"]
  AI[".ai guidance<br/>repo-map + task routing"]
  Examples["Neighboring examples<br/>contracts + tests"]
  Soul["Soul<br/>markdown policy"]
  Tools["Tools<br/>typed capabilities"]
  Memory["Memory<br/>local state and recall"]
  Endpoint["Endpoint<br/>HTTP or local handler"]
  Eval["Eval<br/>goldens and traces"]
  Obs["Observability<br/>JSONL telemetry"]
  Gen["Optional scaffold<br/>soulforge new"]
  Deploy["Deployment<br/>copyable project"]

  Dev --> Prompt --> AI --> Examples --> Soul --> Tools --> Memory --> Endpoint --> Eval --> Obs --> Deploy
  AI -. optional accelerator .-> Gen -. starting structure .-> Soul
  Tools --> Obs
  Endpoint --> Obs
  Memory --> Eval
```

## Primitive Contracts

| Primitive | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `souls/` | Markdown with validated frontmatter | Human-readable policy | None | Versioned markdown diffs |
| `tools/` | Typed schema inputs, soul `planning` metadata, optional read-only Provider inputs, curated knowledge corpora, ERC-8257 registry snapshots, public-text content contracts, validated tool plans, CodeAct dependent-step plans, soul markdown plus optional NFT traits, worker soul markdown signatures, wallet activity samples, router specialist briefings, expected pre-response side effects plus receipts | Schema-validated objects, compiled planning directives, current-turn provider context, provenance-carrying knowledge matches, task-focused tool-selection briefs with typed-schema readiness warnings, pre-invocation endpoint/schema/payment plans and input preflight reports, voice-gated exact-text receipts, planned-call receipts that copy the source plan step and redact argument values, replayable CodeAct program artifacts, persona prompts plus stable routing tags and CrewAI-compatible role/goal/backstory briefs, dispatch-ready worker contracts with issue codes, eval-facing tool-call traces and compiled soul execution-check configs from execution filters, wallet profiles with transaction-flow, sampled-activity recency, planner-facing behavior summaries, and signing/outbound authority caveats, trust-boundary reports for quoted untrusted context, tool-taxonomy buckets with side-effect classes and context-readiness issues, route pass-through artifacts from exactly one specialist, pre-response finalization reports with hashed effect/receipt sets | External calls, local side effects; planning-contract compilation, providers, knowledge retrieval, voice gating, persona generation, worker-contract validation, CodeAct compilation, post-scan tool brief ranking, pre-invocation plan creation, wallet flow/behavior summarization, planned-call receipt creation, route pass-through execution, response-finalization checks, and execution-filter eval trace capture must be side-effect free unless a caller-provided specialist executor explicitly performs work | Receipts and typed errors; deterministic planning prompt artifacts; deterministic provider prompt artifacts; stable corpus chunk IDs; registry scan receipts plus deterministic schema-aware tool brief ordering and invocation-readiness warnings; exact-text public-output receipts bound to job/mode/destination; planned-call receipts bound to turn id and plan step; CodeAct program hashes plus declared tool/state dependencies; persona profiles deterministic from source soul + trait inputs; worker contracts deterministic from source soul markdown; wallet recency/behavior summaries deterministic from sampled transactions and risk flags; pass-through responses carry briefing/response hashes; finalizer receipts hash expected side effects and observed receipts; filter traces redact raw tool outputs |
| `endpoints/` | HTTP/local requests, MCP resource URIs, A2A discovery requests and JSON-RPC task messages, endpoint routes exposed as callable tool contracts, endpoint startup manifests plus credential/tool availability inputs, agentic request/tool/resume loop inputs, provider/application handler outputs checked against Zod schemas with retry budgets, signed webhook callbacks, paid-route x402 receipt material, idempotency keys for side-effecting requests, rate-limit subjects for caller budgets | Structured responses, Agent Cards, endpoint-tool invocation artifacts, fail-fast startup readiness receipts, agentic loop outputs with request/output hashes, validated handler outputs plus hash-only validation retry receipts, signed webhook receipts, webhook dispatch results, API-key auth receipts, idempotency receipts, rate-limit receipts/headers, x402 verification receipts, composed x402 paid-handler responses, A2A discovery/task receipts, soul discovery indexes, tool primitive indexes, eval scorer indexes, observability module indexes, memory module indexes, endpoint primitive indexes, research-note indexes with extracted build learnings, action-format guardrail reports, receipt replayability reports, and doc bundles | Tool calls, payment checks, auth checks, rate-limit reservation, idempotency reservation/replay, signed webhook verification and handler dispatch | Request, receipt, webhook verification, webhook dispatch, API-key/rate-limit/idempotency/x402 verification, startup readiness, validation-retry attempts, endpoint-tool invocation, paid-handler replay receipts, agentic-loop resume receipts, A2A discovery/handler, and resource-discovery traces |
| `memory/` | Records, transcripts, recall text, soul `memory_blocks` declarations, runtime block snapshots, rich application messages, procedural documents, explicit self-edit write/delete calls, tier-promotion signals, optional scoring weights, scored recall results, typed state snapshots and state-write patches, session-scoped state write patches, optional parent session lineage, records selected for git snapshot export, retention policy inputs | JSON/SQLite records, lean model-context message sets with skipped-message compression receipts, validated in-context memory prompt blocks, structured procedure records, deterministic prompt blocks, self-edit receipts with before/after state, promotion plans for replayable memory actions, recall ranking diagnostics, budgeted recall prompt blocks with provenance and skip receipts, typed state validation reports, shared-state write receipts, available root→leaf lineage chains, git-trackable Markdown memory files plus manifests and manifest diffs, keep/archive/delete retention plans with policy hashes | Local persistence; model-context compilation, recall-context rendering, snapshot rendering, retention planning, promotion planning, and recall diagnostics are side-effect free until explicit write | Provenance, transcript hashes, named memory-block validation issues, model-context compression receipts, procedural source URIs, replayable mutation receipts, deterministic promotion action plans, recall score components and uncertainty issue codes, recall-context budget/score skip issue codes, typed state-schema issue codes, lineage retention boundaries, stable snapshot paths, content hashes, and retention reason codes |
| `eval/` | Souls and goldens, repeated epoch runs, trace JSONL, artifact-shaped outputs, action-format contracts, typed assertion metrics, expected-refusal boundaries, persona scope-boundary and explicit voice/refusal-boundary checks from frontmatter plus `# Refuses`, repeated-output persona drift batches, wallet-profile coverage checks for planner-ready flow, recency, behavior, authority caveats, and digest evidence, knowledge-retrieval coverage checks for expected corpus documents, matched terms, provenance, and score components, tool-selection-brief checks for candidate names, selection reasons, schema readiness, side-effect classes, and dry-run defaults, MCP resource-discovery coverage checks for stable `soulforge://` primitive URIs and replayable read receipts, prompt-injection boundary checks for untrusted context, trace-redaction checks and sanitized export events for replay/export safety, summary-only handoff context-filter traces, multi-chunk hallucination grounding context, planning-before-tool traces, scratchpad-action traces, loop-stop traces, step-preparation traces, state-write traces, type-declared event-routing traces for schema/handler/terminal coverage, receipt replayability traces for economic actions, side-effect completion traces for persistence/telemetry before response, response-finalization report coverage for hash-backed required-effect receipts, trace-integrity traces for replayable correlation/span/receipt structure, idempotency boundary traces for replay/no-duplicate endpoint side effects, rate-limit boundary traces for endpoint quota enforcement, artifact handoff traces for structured producer→consumer boundaries, tool latency traces with duration evidence and per-tool/aggregate budgets, guardrail coverage traces with required safety receipts and block reasons, availability-SLO traces with request success-rate and latency evidence, receipt-latency traces that prove replay receipts are emitted before response inside latency budgets, schema-retry traces proving typed-output validation failures retried with receipts before response, MCP Sampling boundary traces proving legacy sampling is capability evidence only with bounded iterations, balanced tool results, denial reasons, and replay receipts, processor-export traces proving observability sink fan-out emitted batch/receipt/count evidence, model-fallback traces with source→target routes, receipts, reasons, and recovery evidence, coordination-mode traces proving named multi-agent patterns are declared before dispatch, expected tool-call coverage traces, economic-action boundary traces proving cap/payment authorization and receipts bracket live side effects, tool-call traces with optional exact sequence contracts, bounded-concurrency async golden execution, context-window budget traces, and compression receipts | Scores, traces, cache, reduced epoch summaries, typed assertion reports, action-format reports, artifact-contract reports, artifact-handoff reports, refusal-boundary reports, persona fidelity reports, prompt-injection boundary reports, trace-redaction reports plus sanitized trace events, handoff context-filter reports, hallucination grounding reports, planning-trace reports, scratchpad-action alignment reports, loop-stop termination reports, step-preparation reports, state-write coverage reports, event-routing coverage reports, receipt replayability reports, side-effect completion reports, idempotency boundary reports, context-budget reports, rate-limit boundary reports, tool-latency-budget reports, telemetry-kind coverage reports, processor-export coverage reports, guardrail coverage reports, model-fallback coverage reports, availability-SLO reports, and ShareGPT exports | Local cache/traces | Replayable golden outputs, score details, and deterministic issue codes |
| `observability/` | Cost, latency, error, receipt events plus optional span hierarchy fields | JSONL events, processor fan-out/export batches, spend attribution reports, cost anomaly reports, model usage, prompt-cache efficiency, token-pressure, output-efficiency, cost-per-success efficiency, availability SLO/error-budget reports, error-budget burn paging/watch reports, model I/O ratio, model stop-reason reports, model fallback reports with source→target route grouping, recovery rates, and average fallback costs, model policy audits for allowed/denied model and required-upstream drift, subagent model-routing budget audits, context-compaction checkpoint boundary audits, handoff quality reports for route success/briefing/receipt gaps, guardrail coverage reports for expected safety checks and block receipts, per-turn cost reports, session health reports, expected tool-call coverage reports, per-tool latency budget reports, telemetry-kind coverage reports, throughput dashboards, idle-gap audits, budget status, burn-rate forecasts, receipt completeness and receipt-latency audits, latency SLO dashboards, latency regression reports, error-rate dashboards, retry-storm reports, heartbeat freshness audits, trace timelines, trace sequence diagrams, critical-path reports, trace integrity audits with duplicate receipt-ID checks, span hierarchy audits for trace → agent → generation/tool/handoff/guardrail parentage | Local append-only files plus optional caller-owned processor exports | Trace/session/turn/span IDs plus typed freshness, health, availability SLO, instrumentation coverage, throughput, processor-export failure records, model-token/cache/context-pressure/output-efficiency/I-O-ratio/stop-reason/fallback/policy/routing-budget usage, compaction checkpoint issues, handoff route quality, integrity, hierarchy, anomaly, coverage, latency-budget, regression, retry-loop, error-budget burn, and critical-path issues for replay-breaking telemetry gaps |

## Economic Boundary

Base-native economic actions are tool calls, not soul fields and not framework lifecycle hooks. A soul may define policy and refusal conditions. A tool owns executable contracts and safety checks.

```text
soul policy -> typed economic tool -> cap/payment boundary -> Base/Bankr -> receipt -> obs/eval/memory
```

Required controls:

- dry-run default
- explicit live flag
- network allowlist
- spending cap
- idempotency key
- scoped wallet or sub-account
- receipt persistence
- observability event

Network-aware tools should depend on canonical network ids from `tools/network-capability-filter`. Current built-in EVM metadata covers `base`, `base-sepolia`, and `robinhood-testnet` (`eip155:46630`, RPC `https://rpc.testnet.chain.robinhood.com/rpc`). Robinhood mainnet is intentionally not declared until public chain metadata exists. Use `tools/capability-matrix/` before dispatch when a caller needs a replayable report proving available tools match the target network, schema requirements, side-effect class, and explicit wallet boundary.

## AI-Native Design

Most repos are difficult for coding agents because architecture is implicit. SoulForge makes it explicit:

- `.ai/repo-map.json` tells agents where things live.
- `.ai/task-routing.md` maps natural-language requests to primitives.
- Examples show the same file structure repeatedly.
- Templates provide optional known-good starting structures.
- Tools expose typed contracts. `tools/receipt-reconciler` adds a side-effect-free pairing audit for action and receipt IDs before persistence, replay, or operator reporting treats an economic action as complete.
- Eval goldens define expected behavior.
- Observability makes side effects inspectable.
- Docs state invariants near the code they govern.

## Natural-Language Task Routing

When an AI coding agent receives a request, it should translate the request into primitives before writing code:

| User asks for | Required primitives |
| --- | --- |
| Research agent | `souls/`, local tools, endpoint/example, eval, observability |
| Agent with memory | `memory/`, reflection, recall, memory failure tests |
| x402-paid agent | endpoint payment boundary, receipt capture, eval, observability |
| Bankr or trading agent | `tools/bankr/`, dry-run default, caps, idempotency, receipts |
| Long-horizon monitor | memory checkpoints, idempotent actions, scheduler docs, eval replay |
| Planner/executor | planner soul, executor tool, typed handoff records, trace capture |

The generator can accelerate this routing, but the agent must still inspect and wire the relevant primitives directly.

## Endpoint Workflow Shape Selection

ADK-style `Sequential`, `Parallel`, and `Loop` workflow agents map to endpoint handler shapes in SoulForge, not to a hidden runtime:

| Workflow shape | Endpoint pattern | Correct when | Required boundary |
| --- | --- | --- | --- |
| Sequential | Chained tool calls in one endpoint | Step N reads outputs from step N-1 | Validate every read against prior named writes. |
| Parallel | Concurrent independent calls plus deterministic join | Sibling inputs are complete before dispatch | Reject sibling reads from another sibling's writes; declare the join strategy. |
| Loop | Poll/resume handler with bounded attempts | The same step repeats until a named condition fires | Declare retry budget, polling interval, and explicit `loop_stop` predicates. |

`endpoints/src/workflow-shape.ts` turns that design choice into a deterministic plan/risk report before the handler is wired, so coding agents do not accidentally turn a sequential dependency into parallel mutable-state coupling.

## Agent Loop vs. Deterministic Step Graph

Every multi-step soul faces a structural choice: does the model control the sequence, or does the developer?

| Dimension | Agent loop | Deterministic workflow |
| --- | --- | --- |
| Who decides next step | The model at runtime | The developer at design time |
| Correct when | Required steps are unknowable in advance | Required steps are fully known before execution |
| Failure mode | Model improvises a bad sequence | Typed mismatch halts and surfaces the bug early |
| Replayability | Hard — model may choose differently on retry | Easy — checkpoint per step, resume from last good state |
| Soul to use | `tool-planner` or open-ended soul | `deterministic-workflow` soul |

**Prefer deterministic workflows** when: the pipeline maps a known data shape through a known sequence of transformations. Research-fetch → extract → draft → publish is always that sequence; the model should not reorder it.

**Prefer agent loops** when: the next step depends on what the previous step returned in a way that cannot be specified upfront. Debugging an unknown codebase, answering questions across an unfamiliar document corpus, or planning in a dynamic environment all require the model to decide what to do next.

**Typed handoff records** are the key invariant for deterministic workflows. Each step declares its input and output schema. The state flowing between steps is a named record, not an untyped context blob. See `souls/examples/deterministic-workflow-soul.md` for the reference pattern.

**Checkpoint after every step.** A deterministic workflow without checkpoints cannot be debugged or resumed. The checkpoint is a serialized copy of the handoff record after a successful step — enough to restart from that point without re-running earlier steps. For batch or parallel super-steps, completed sibling step receipts are pending-writes records: resuming must skip every step whose checkpoint already exists and run only the missing siblings. `tools/workflow-checkpointer` implements this with `writeCheckpointOnce`, `planPendingWritesRecovery`, and `shouldSkipCompletedStep`.

**Export the workflow contract separately from executable code.** A `WorkflowDefinition` contains `run` functions, so the executable object is not a safe registry artifact. `tools/workflow-manifest` emits a data-only manifest with ordered step names, event sockets, optional input/output key annotations, and SHA-256 implementation hashes; its diff report marks socket/shape drift as breaking while keeping source code out of the artifact.

Reference implementation: `tools/tool-planner` owns turn-by-turn planned tool calls. `tools/codeact-planner` owns the narrower CodeAct surface: when the dependency graph is already known, it validates the declared reads/writes and emits one hashed program artifact instead of asking the model to drive every intermediate observation. `tools/planning-contract` bridges soul-level planning posture to execution by compiling `planning` frontmatter and by rendering caller-declared GOAP scratchpad action plans with named subgoals, reasons, fallback text, and optional read/write keys before tool dispatch.

## Multi-Agent Delegation Modes

When one soul delegates to another, there are three structurally distinct modes. Choosing the wrong one produces ordering bugs, latency waste, or untraceable state. Name the mode explicitly in the orchestrator soul's plan block before executing.

| Mode | When to use | How context moves | Key risk |
| --- | --- | --- | --- |
| **Sequential dispatch** | Stage N needs stage N-1's output as input | Explicit briefing passed as structured input to each specialist | Latency — stages cannot overlap |
| **Parallel dispatch** | Specialist inputs are independent; latency matters | Concurrent dispatch; results collected into a keyed dict after all complete | Ordering dependency hidden at design time causes incorrect merges |
| **Shared-state pipeline** | Specialists build incrementally on each other's outputs without needing a coordinator to repackage between calls | Specialists read/write a shared state object; execution order declared upfront | State mutation order is invisible — specialist B may see a stale value if A has not yet written |

Reference implementation: `souls/examples/workflow-orchestrator-soul.md` demonstrates all three modes within a single orchestration pattern. The soul's `# Delegation Modes` section specifies when each mode is correct and what state discipline it requires.

**Default to sequential dispatch** unless you have measured the latency cost and confirmed that no parallel specialist reads a value written by another parallel specialist. Parallel dispatch bugs are silent; sequential dispatch bugs surface immediately as empty inputs.

**Shared-state pipeline** is only appropriate inside a session (state is ephemeral). For stateless HTTP endpoints, pass outputs explicitly between calls — do not rely on shared mutable state as a coordination mechanism.

**Context-isolated fan-out** is the parallel counterpart when specialist inputs are independent. Use `tools/fanout-runner` to dispatch independent specialist tasks concurrently, but enable `enforce_context_isolation` or call `validateContextIsolation()` first so raw parent transcripts/history cannot leak through keys such as `messages`, `transcript`, or `full_context`. This turns the minimal-briefing rule from style guidance into a pre-dispatch guard.

## Route Pass-Through Mode

Agno's lighter `route` coordination mode is distinct from terminal handoff and workflow coordination. In SoulForge, `tools/handoff-router` owns this surface with `routeAndPassThrough()`: classify a request, write a minimal specialist briefing, select exactly one specialist, execute that specialist through a caller-provided function, and return a normalized router response with briefing and response hashes.

Use route pass-through when:

- The dispatcher should remain the user-facing surface.
- Exactly one specialist should answer the turn.
- The caller needs a replayable response artifact instead of a silent terminal handoff.

Do not use route pass-through for multi-specialist synthesis; use a workflow coordinator or explicit parallel dispatch instead.

## Pub-Sub Event Delivery

Broadcast coordination needs a different boundary from point-to-point handoff. `tools/event-dispatcher` owns the publisher-side contract: classify a trigger to a typed topic, validate payload fields, generate an idempotent event id, publish once, and emit observability. It remains fire-and-observe; it does not wait for subscriber acknowledgments.

When a coordinator needs to know who should receive an event, use `planTopicDelivery()` before dispatch. Subscribers self-register exact topics such as `document.extracted` or namespace topics such as `document.*`; inactive, invalid, or version-lagging subscribers become structured issues. The plan is deterministic and side-effect free, so routing can be evaluated or replayed without invoking handlers.

## Memory Write Queue Pattern

CrewAI-style background memory saves are useful only when they are still accountable. `memory/src/write-queue.ts` owns the SoulForge version: `enqueue()` returns a queued receipt without blocking the hot path, and `drain()` must be awaited at an explicit safe boundary so failed writes become receipts rather than silent loss.

Use a memory write queue when:

- The current turn should not wait on slow durable storage.
- The caller can keep an in-process queue alive until a checkpoint, response boundary, or worker shutdown.
- Write success/failure must be replayable through job ids, trace/session/turn ids, and final receipts.

Do not use it to hide critical side effects after a serverless response. If persistence changes user-visible truth, drain before responding.

## Session Resume Context Pattern

Claude Agent SDK-style full-history resume is useful only when the resumed context is explicit and budgeted. `SessionStore.lineage()` returns the available root→leaf chain for compressed or forked sessions; `memory/src/session-resume-context.ts` turns those records into a deterministic prompt block with state snapshots, transcript turns, and skip receipts.

Use session resume context when:

- A long-horizon run should continue from prior transcript/state rather than semantic recall.
- Compression or fork handoffs need a visible ancestry chain.
- The caller needs context-window accounting before handing resumed history to a model.

Do not treat it as hidden memory. If a turn, state snapshot, or header does not fit the declared budget, the resume receipt must say what was skipped and why.

## Knowledge Retrieval vs Memory

Curated reference material is **knowledge**, not memory. Knowledge retrieval reads operator-maintained corpora such as product docs, policies, manuals, schemas, and source-of-truth reference pages. Memory stores interaction-derived facts: user preferences, session summaries, prior tool receipts, and state needed to resume work.

Do not place corpus facts in user/session memory just to make them searchable. A knowledge retrieval tool should return provenance-carrying chunks (`document_id`, `uri`, excerpt, matched terms) and stay side-effect free. `tools/knowledge-retriever` implements the local deterministic baseline for this pattern.

Use knowledge retrieval when:

- The source should be updated by editing a corpus document, not by chatting with the agent.
- Answers must cite the document or chunk that grounded them.
- Multiple users/sessions share the same reference base.

Use memory when:

- The fact was learned during interaction.
- The value changes per user, session, wallet, or run.
- The state is needed for reflection, recall, resume, or audit of past behavior.

## Endpoint-as-Tool Request Planning

A full endpoint can be wrapped as a single callable tool when an outer agent needs composition rather than delegation. `tools/endpoint-tool` owns this boundary: it validates input schemas, calls HTTP endpoints, validates output schemas, and returns a normalized observation event.

Before live fetch, callers should run `tool.plan(input)` to produce a side-effect-free request plan. The plan expands GET query parameters and records method, URL, header names, and stable SHA-256 hashes of the input/body, but never returns header values or request body contents. This gives approval gates, eval goldens, and observability previews a replayable preflight artifact without leaking secrets or executing the inner endpoint.

## Local Tool Manifest Pattern

Convention-over-configuration tool discovery is safe only when the discovered surface becomes an explicit artifact. `tools/local-tool-manifest` validates caller-discovered local tool descriptors, fails closed on unsafe paths, duplicate names, missing schemas, missing network scopes, and side-effecting tools that do not default to dry-run, then emits a stable manifest id.

Use it before placing a local tool library into model context. The manifest is not a runtime singleton and does not scan the file system itself; callers may discover descriptors however they want, but the replayable boundary is the deterministic manifest and its issues. `eval/score/local-tool-manifest-coverage.ts` verifies that boundary stays model-context safe: stable id, count-matched entries, schemas, dry-run defaults for side effects, economic network scopes, and manifest-level issue echoing.

## Provider Context Pattern

Some context is needed before every model call but is not a tool and should not be stored as memory by default: current time, inbound channel, user relationship data, feature flags, live prices, or platform constraints. SoulForge calls these read-only suppliers **Providers**.

Provider context also owns the static/dynamic instruction boundary: stable soul identity and policy should render first as a cache-friendly static prefix, while current-turn Provider values render as dynamic instructions that are not persisted into history. This implements the `instructions` vs `system_prompt` split from `research/2026-05-20-pydantic-ai.md` without turning SoulForge into a runtime framework.

A Provider runs at the request boundary, before the model sees the turn. It returns a serializable value plus a stable `snake_case` name and purpose. Providers must be side-effect free; if they can mutate state, charge money, post, sign, or call a user-facing capability, they are tools instead. If the value must survive the turn, persist the resolved artifact through `memory/` explicitly.

Reference implementation: `tools/provider-context` resolves Provider lists into typed context artifacts and deterministic prompt blocks, with fail-closed issue reporting for missing requirements, bad names, resolver failures, and non-serializable values. `eval/score/provider-context-coverage.ts` verifies expected providers, typed issue evidence, read-only current-turn prompt labels, and static/dynamic prompt separation. The pattern is drawn from ElizaOS provider context research (`research/2026-05-26-elizaos.md`).

## Trust Boundary Labeling Pattern

Prompt injection is an information-flow problem before it is a model-quality problem. Retrieved web text, tool output, and third-party documents should be labeled `untrusted`, rendered as quoted context, and kept out of `system` / `developer` control sections. `tools/trust-boundary-labeler` owns this preflight boundary: it produces deterministic quoted context blocks plus a receipt that names duplicate ids, empty chunks, dangling references, and untrusted content copied into control prompts.

Use it when:

- A Provider, endpoint, or retrieval tool injects external text into the next model call.
- A prompt builder separates stable control policy from dynamic context.
- Eval or observability needs a replayable receipt proving untrusted data was quoted rather than promoted to instructions.

Do not use trust labels as a sanitizer. The content may still be hostile; the guarantee is placement discipline and inspectable receipts.

## Approval Gate Pattern

Irreversible workflows need an explicit human decision boundary, not contextual inference. A gate is different from a filter: a filter blocks or annotates a tool call automatically; an approval gate pauses a deterministic pipeline until a named reviewer returns `approve`, `reject`, or `revise`.

`tools/approval-gate` owns this primitive. Before execution, `validatePipeline()` checks that every gate's approve/revise routes point at unique declared step IDs and that gate options exist. At runtime, `pauseAtGate()` returns a paused handoff record, `recordDecision()` resumes/halt/revises from the recorded decision, and `refuseInference()` refuses to treat silence, timeout, or informal assessment as approval.

Use approval gates when a workflow can send, publish, spend, delete, or otherwise cross a human-risk boundary. Approved resumes carry checkpoint data forward; previous automated steps should not be re-run just to reach the same gate again.

## Execution Filter Pattern

Some safety, observability, and policy requirements are horizontal — they apply to every tool call, not to one specific agent. Baking these checks into each soul's body produces repetitive policy, inconsistent enforcement, and no single audit point.

The execution filter pattern solves this with a wrapper soul that intercepts at two explicit points around any tool invocation:

- **`before_tool_call`** — synchronous, blocking. Validates inputs against policy (spending caps, domain allowlists, PII detection, rate limits) before any side effect fires. If a check fails, execution stops here.
- **`after_tool_call`** — runs after the tool completes. Captures cost, latency, and output quality signals; redacts PII if found in outputs; emits traces to both observability and eval.

This maps directly to soulforge's primitive boundary: the filter soul owns *interception policy*; the downstream agent soul owns *task policy*. Neither modifies the other.

When to use a filter soul vs inline soul logic:

| Concern | Where it belongs |
| --- | --- |
| Check applies to one tool in one agent | Inline in that agent's soul `# Tools` section |
| Check applies to any tool call across multiple agents | Execution filter soul |
| Check requires blocking before execution | `before_tool_call` in filter |
| Audit/capture needed after execution | `after_tool_call` in filter |
| Transform or rewrite outputs | Separate critic/reviewer soul, not a filter |

**Filter checks must be deterministic.** Pre-call checks run synchronously before the tool fires; they must be rule evaluation (pattern match, cap comparison, allowlist lookup), not LLM calls. LLM-as-judge runs async post-call as an eval concern, not a safety gate.

**Every intercept writes an event.** A filter that runs silently provides false confidence. The obs event is the filter's output — not optional, not async buffered. Passed calls and blocked calls both write. Blocked calls log the reason category, never the triggering payload.

Structured soul frontmatter can declare `pre_execution_checks` / `post_execution_checks`; `tools/execution-filter` compiles those declarations into the same runtime `FilterConfig` used by the intercept runner and returns named issues for malformed policy. A malformed declaration should block startup rather than degrade into no safety boundary.

Reference implementation: `souls/examples/execution-filter-soul.md`.

## Colocation Principle

The most important structural norm in SoulForge is that a soul file should be self-describing: a reader should understand what the agent does, what tools it uses, what output it produces, and under what conditions it refuses — all from a single document.

This means:

- **`output_schema: "#Section"`** — prefer embedding the output schema in the soul file as a fenced JSON block and pointing to it with a fragment reference. A separate `.json` schema file is acceptable for schemas shared across multiple souls, but the default is colocation.
- **Tools declared in the soul body** — the `# Tools` section lists every tool the agent may call, what it does, and when. An endpoint or harness may provide additional tools; the soul should still list them explicitly so the document is self-contained.
- **Retry budget in frontmatter** — `max_retries` on the soul, not in a harness config file, so the structured-output contract and the failure budget are readable together.

The payoff: a developer or AI agent can read one file and understand the full contract. Nothing is wired up elsewhere. This is deliberately different from framework patterns that declare tools, schemas, and policies in separate configs and wire them at runtime.

## Loop Termination Policy

Every soul that runs a multi-step loop needs an explicit stop condition. "The model decides when it's done" is not a stop condition — it is a budget leak and a reliability gap.

SoulForge names two complementary stop mechanisms:

**1. `loop_stop` frontmatter field — named exit predicates**

A soul may declare a list of named exit predicates in frontmatter:

```yaml
loop_stop:
  - evaluation_passed
  - retry_budget_exhausted
  - tool_called:finalAnswer
  - step_count:20
  - tokens_used:4000
```

Each predicate is checked after every step. The loop stops on the first predicate that matches. Predicates are OR-composed — the loop does not require all to fire. The soul body must document what each predicate means and when it can become true. `tokens_used:N` is evaluated from trace token fields such as `usage.total_tokens`, `tokens_used`, or prompt/completion/reasoning token parts so eval can catch context-budget leaks as executable contract failures.

This is different from `max_retries`, which is a schema-validation retry budget (typed output souls only). `loop_stop` is for any multi-step loop — quality-check loops, tool-planning loops, search loops.

**2. Explicit loop contract in the soul body**

For souls with a meaningful loop (more than one step), declare a `# Loop Contract` section that lists:

- The sequence of operations per cycle (e.g., generate → evaluate → check → retry)
- The exit conditions, in priority order
- What state is carried forward across cycles (context, critique, draft history)
- What happens when the budget is exhausted (return best-effort, surface the reason)

The loop contract is human-readable policy. It does not enforce itself. The implementation is responsible for honoring it. The contract's value is auditability: a reviewer should be able to read the soul and predict exactly when the loop stops.

**Reference:** `souls/examples/evaluator-optimizer-soul.md` — demonstrates both a `loop_stop` frontmatter declaration and a `# Loop Contract` section for a generator→evaluator quality loop. See also `souls/examples/tool-planner-soul.md` for the open-ended case where the model controls step selection but the loop still has a named exit budget.

## Type-Declared Event Contracts

When a pipeline has multiple steps handled by different souls, an orchestrator needs to know which soul handles which event type. There are two ways to solve this:

| Approach | How routing works | When to use |
| --- | --- | --- |
| **Name-dispatch** | Orchestrator has a table: `event_type → soul_name`. Explicit, auditable. | Fixed pipelines where the set of steps is known at design time. |
| **Type-declared** | Each soul declares `input_event_types` and `output_event_types` in frontmatter. Orchestrator discovers routing by reading soul frontmatter. | Extensible pipelines where new souls can be added without editing a routing config. |

The type-declared approach is inspired by LlamaIndex Workflows, where `@step`-decorated functions register themselves by their Python type signatures. The framework builds the routing graph automatically from those signatures. The same idea applies in soulforge without Python: a soul can declare its event types in frontmatter, and a coding agent or orchestrator can wire the pipeline by reading those declarations.

**When to use type-declared routing:**
- A pipeline is designed to be extended by adding new souls without modifying existing ones.
- The orchestrator is a coding agent (not a human) that will discover souls by scanning a folder.
- Different teams own different souls and should not need to coordinate on a central routing config.

**When to use name-dispatch:**
- The pipeline sequence is fixed and must be auditable from a single routing document.
- Tracing a request through the pipeline requires knowing exactly which soul handled each step.
- The routing logic has conditional branches (if step A returned X, go to B; if Y, go to C) — this is hard to infer from types alone.

**Frontmatter convention for type-declared souls:**

```yaml
input_event_types:
  - DocumentExtracted       # the soul handles this event type
output_event_types:
  - DocumentSummarized      # the soul emits this event type on success
  - DocumentFailed          # the soul emits this event type on failure
```

Event type names should be PascalCase, globally unique within the pipeline, and map to a schema defined in the pipeline's event registry (a shared JSON file, not embedded per-soul). The soul's `# Handoff Record` or `# Output Schema` section defines the payload for each output event type it declares. Use `tools/event-routing-graph` to validate both the routing graph and the registry coverage before execution; emitted events with no handler must be marked `terminal: true` in the registry.

For A2A endpoints, validate task transitions before persistence and validate structured artifacts before response emission. `tools/a2a-task-lifecycle` keeps the protocol's pause states (`input-required`, `auth-required`) and terminal states explicit, rejecting illegal transitions and empty artifacts without performing I/O.

An orchestrator discovers the routing graph by: (1) scanning souls for `input_event_types` and `output_event_types` declarations, (2) building a map from event type to handling soul, (3) executing steps in topological order. Step N's `output_event_types` must be a subset of Step N+1's `input_event_types`.

## Typed State Schema

Multi-step agents accumulate state across tool calls. Soulforge souls use `state_keys_written` in frontmatter to name the keys they write. This naming is necessary for auditing but not sufficient for validation — it says what keys exist, not what shape they hold.

The **typed state schema** pattern extends this convention by declaring key types alongside key names. A soul or endpoint declares:

```yaml
state_schema:
  research_findings: string[]
  draft: string
  fact_check_report: "{ passed: boolean, issues: string[] }"
  stage_log: "{ stage: string, status: string, error?: string }[]"
```

This declaration serves three purposes:

1. **Coding agent guidance.** When a coding agent assembles an endpoint that uses this soul, it can validate that tool outputs match declared key types before wiring them up — catching type mismatches at assembly time, not execution time. `tools/socket-validator` owns the workflow-socket version of this boundary: it checks malformed socket declarations, missing required handoff keys, optional absent keys, simple JSON Schema type mismatches, and finite `enum` / `const` literal contract mismatches before any step runs.

2. **Endpoint harness validation.** An endpoint can validate state reads and writes against the schema at runtime, emitting a typed error when a tool writes a value that does not match the declared type. This surfaces contract violations as named errors, not silent data corruption. `memory/src/state-schema.ts` provides the copyable parser/validator for this boundary; use `validateSoulStateSnapshot()` before persisting or resuming a state snapshot.

3. **Eval coverage signal.** A golden test can assert that every declared state key was written at least once during a successful run. Keys that are declared but never written indicate dead code or a missing tool call. `eval/score/state-write-coverage.ts` implements this check over trace events and fails closed on missing or undeclared state writes.

**Relationship to `state_keys_written`:**

`state_keys_written` remains the minimal declaration — just the names, enough to audit which keys the soul touches. `state_schema` is the extended form for souls that need validation. Not every soul needs it; a simple single-turn agent with no shared state needs neither. Add `state_schema` when:

- Multiple tools read from and write to the same state object.
- An orchestrator or eval harness needs to validate intermediate state between stages.
- The soul is used as a component by another soul (the outer soul's tool contract includes the inner state shape).

**Convention:**

```yaml
# minimal (always enough for auditing)
state_keys_written:
  - research_findings
  - draft

# extended (add when validation is needed)
state_schema:
  research_findings: string[]
  draft: string
```

State key naming follows the existing convention: `<kind>:<stable-id>` for long-term keys, plain camelCase or snake_case for session-scoped keys. State schema types use TypeScript-compatible type strings. Complex types should reference a named interface in the module's TypeScript source, not embed a full inline definition.

This pattern is drawn from Haystack's `state_schema` agent contract (research: `research/2026-05-28-haystack.md`), where `Agent` components declare typed state keys that tools read from and write to, enabling validation of state access before execution.

---

## What This Is Not

- Not a runtime package.
- Not a provider wrapper.
- Not a hidden orchestrator.
- Not a LangChain, AutoGPT, or plugin-runtime clone.
- Not a place for generated opaque soul formats.
- Not a graph execution engine — if you need a state machine with edges, you have a deterministic workflow problem, not a soul problem. Use `deterministic-workflow-soul.md` and typed handoff records.

The bet: agents should be easy to create, hard to create incorrectly.
