# memory/

Local-first memory primitives for SoulForge agents. Memory is explicit infrastructure, not hidden agent state: callers choose paths, trigger reflection manually, and persist provenance so evals and humans can replay what happened.

## Contract

| Layer | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| Memory Blocks | soul frontmatter `memory_blocks`, runtime block snapshots | validated in-context prompt blocks | None | deterministic prompt rendering with named issue codes |
| Model Context | rich application messages, context budget, pinned/recent hints | lean model-message context plus compression receipt | None | deterministic UIMessage/ModelMessage-style selection with skipped-message receipts |
| Short-term | typed key/value entries | in-process entries | `Map` mutation only | inspectable during process lifetime |
| Long-term | namespace, key, JSON value, tags, TTL, provenance | SQLite record | local SQLite write | stable id, timestamps, provenance |
| Recall | id, text, metadata, embedding backend, scored query results | ranked recall results and diagnostics for weak matches, near ties, recency/importance dominance | local SQLite vector write; diagnostics are side-effect free | deterministic local hash embeddings plus replayable score breakdowns |
| Git Snapshot | memory records, namespace, text or JSON value | deterministic Markdown files plus manifest | optional local file writes | stable paths, sorted JSON, SHA-256 content hashes |
| Retention Plan | memory/session records plus TTL, tag, importance, and count policy | keep/archive/delete plan with reason codes and policy hash | None | deterministic side-effect-free pruning receipt before mutation |
| Reflect | session id, transcript turns, tags, correlation ids | summary, facts, decisions, open questions | long-term + recall writes, telemetry | transcript SHA-256 and provenance |
| Session | session id, full transcript, state snapshot, state write patch, optional parent session lineage, TTL, lineage records selected for resume | SQLite session record, state-write receipts, root→leaf lineage chains, budgeted resume prompt blocks with skip receipts | local SQLite write; resume-context rendering is side-effect free | full transcript + state for deterministic resumption; replayable shared-state writes; ancestry across compression/fork handoffs; deterministic context-window receipts |

## Modules

| Module | Path | Purpose |
| --- | --- | --- |
| Model Context | `src/model-context.ts` | Compiles rich application/session messages into lean model context with pinned/recent retention, budget receipts, and skipped-message audit trails. |
| Short-term | `src/short-term.ts` | Per-session scratch state with a typed `Map` API. |
| Long-term | `src/long-term.ts` | SQLite key/value memory with tags, optional TTL, and provenance metadata. |
| Self-edit tool | `src/self-edit.ts` | Explicit memory mutation boundary that turns agent writes/deletes into replayable receipts. |
| Recall | `src/recall.ts` | SQLite recall store with deterministic local hash embeddings, configurable composite scoring, and score breakdowns. |
| Recall Context | `src/recall-context.ts` | Turns scored recall results into budgeted, provenance-carrying prompt blocks with deterministic skip receipts. |
| Recall Diagnostics | `src/recall-diagnostics.ts` | Side-effect-free audit for recall ranking certainty: weak semantic winners, near ties, recency dominance, and importance dominance. |
| Git Snapshot | `src/git-snapshot.ts` | Renders selected memory records into deterministic, git-trackable Markdown files plus a manifest and write receipt. |
| Snapshot Diff | `src/snapshot-diff.ts` | Compares two git snapshot manifests and reports added, removed, modified, unchanged, and per-namespace memory drift before commit. |
| Retention Plan | `src/retention-plan.ts` | Builds side-effect-free keep/archive/delete plans from TTLs, tags, importance, and max-record budgets before callers prune memory. |
| Reflect | `src/reflect.ts` | Manual transcript summarization into long-term memory and recall. |
| Promotion Planner | `src/promotion.ts` | Deterministically maps explicit tier-promotion signals into replayable memory actions before callers mutate storage. |
| Session | `src/session-store.ts`, `src/session-resume-context.ts` | Full session persistence — save and resume complete transcripts + state snapshots; `appendTurn()` atomically adds one transcript turn without a read/modify/write race; `writeState()` updates shared session state with replayable receipts without rewriting transcript history, and optional `expectedStateHash` rejects stale specialist writes; `lineage()` returns available parent→child ancestry across compression or fork boundaries; `buildSessionResumeContext()` turns lineage records into a budgeted prompt block with deterministic skip receipts. |
| Memory Write Queue | `src/write-queue.ts` | Non-blocking memory write queue that returns queued receipts immediately, drains writes at safe boundaries, and records failures without losing later jobs. |
| Memory Blocks | `src/memory-blocks.ts` | Parse soul `memory_blocks` frontmatter, validate runtime snapshots against required/char-limit/tier declarations, and render deterministic prompt blocks. |
| State Schema | `src/state-schema.ts` | Parse soul `state_schema` frontmatter, validate runtime state snapshots before persistence/resume, and fail closed on invalid state-write patches before shared-state mutation. |
| Procedural Memory | `src/procedural.ts` | Parse skill-shaped procedure documents into structured memory records and deterministic prompt blocks. |
| Telemetry | `src/telemetry.ts` | JSONL memory events with trace/session/turn correlation. |

## Environment

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `SOULFORGE_MEMORY_DIR` | no | `~/.soulforge/memory-demo` | Directory used by `npm run memory:example`. |

The primitives accept explicit SQLite paths and do not read env vars directly. Callers create directories before opening SQLite. Missing parent directories throw immediately so memory is never silently created in the wrong place.

## Run

```bash
npm install
npm run memory:example
npx tsx memory/examples/state-schema.ts
npx tsx memory/examples/self-edit.ts
npx tsx memory/examples/procedural-memory.ts
npx tsx memory/examples/promotion-plan.ts
npx tsx memory/examples/session-state.ts
npx tsx memory/examples/session-lineage.ts
npx tsx memory/examples/session-resume-context.ts
npx tsx memory/examples/memory-blocks.ts
npx tsx memory/examples/model-context.ts
npx tsx memory/examples/git-snapshot.ts
npx tsx memory/examples/snapshot-diff.ts
npx tsx memory/examples/retention-plan.ts
npx tsx memory/examples/recall-diagnostics.ts
npx tsx memory/examples/recall-context.ts
npx tsx memory/examples/write-queue.ts
```

The git-snapshot example renders selected memory records into a temporary git-trackable folder, writes deterministic Markdown plus `manifest.json`, prints the write receipt, and removes the temp folder. The snapshot-diff example compares two manifests and prints changed memory files by namespace so an operator can review memory drift before committing. The retention-plan example produces a side-effect-free keep/archive/delete pruning plan with reason codes and a policy hash before any storage mutation. The recall-diagnostics example queries two memories, prints contribution breakdowns, and flags whether ranking certainty is safe to hand to an agent. The recall-context example converts scored recall results into a bounded prompt block with provenance headers and skip receipts. The write-queue example queues a long-term memory write, drains it at a safe boundary, and prints queued/written receipts.

The state-schema example parses a soul frontmatter contract, prints a validation receipt for a runtime state snapshot, and validates a proposed state-write patch before a shared session mutation. The memory-blocks example validates labeled in-context memory before prompt injection and renders deterministic prompt sections. The model-context example compiles rich application memory into lean model messages with skipped-message receipts. The self-edit example writes a preference through the explicit memory tool boundary and prints its receipt. The procedural-memory example parses a skill-shaped procedure into a replayable memory record and prompt block. The promotion-plan example turns tier-promotion signals into deterministic actions without touching storage. The session-state example demonstrates a specialist writing shared state into a persisted session without rewriting transcript history. The session-lineage example shows a compressed/forked session chain resolving from root to leaf. The session-resume-context example turns that lineage into a bounded prompt block so full-history resume has the same budget and skip receipts as recall/model-context compilation.

The example writes `long-term.sqlite`, `recall.sqlite`, and `memory-events.jsonl` under `SOULFORGE_MEMORY_DIR`.

## Verify

```bash
npm run test -- memory
npm run typecheck
npm run lint
```

## API

```ts
import {
  buildGitMemorySnapshot,
  buildRecallContext,
  buildSessionResumeContext,
  compileModelContext,
  diffGitMemorySnapshots,
  diagnoseRecallResults,
  executeSelfEditMemoryTool,
  formatGitMemorySnapshotDiff,
  formatRetentionPlan,
  LongTermMemoryStore,
  MemoryWriteQueue,
  parseSoulMemoryBlocks,
  parseSoulStateSchema,
  parseProceduralMemoryDocument,
  planMemoryPromotion,
  planMemoryRetention,
  ReflectionPipeline,
  renderMemoryBlockPrompt,
  renderRecallContext,
  renderSessionResumeContext,
  SessionStore,
  ShortTermMemory,
  SqliteRecallStore,
  validateMemoryBlockSnapshot,
  validateSoulStateSnapshot,
  validateStateWritePatch
} from "./memory/src/index.js";

const shortTerm = new ShortTermMemory<string>();
shortTerm.set("current-url", "https://example.com");

const contextReceipt = compileModelContext([
  { id: "policy", role: "system", content: "Receipt-backed claims only.", pinned: true },
  { id: "blob", role: "tool", content: "large retrieval blob".repeat(200), importance: 0.1 },
  { id: "turn", role: "user", content: "Answer from compressed context." }
], { maxChars: 220, preserveRecentCount: 1 });
console.log(contextReceipt.included_message_ids);

const blockContract = parseSoulMemoryBlocks(`---\nmemory_blocks:\n  - label: user_context\n    description: durable user context\n    char_limit: 2000\n    tier: core\n    required: true\n---\n`);
if (blockContract.contract) {
  const blockSnapshot = { user_context: "Prefers verified receipts." };
  validateMemoryBlockSnapshot(blockContract.contract, blockSnapshot, { allowUnknownBlocks: false });
  console.log(renderMemoryBlockPrompt(blockContract.contract, blockSnapshot));
}

const longTerm = new LongTermMemoryStore("./data/memory.sqlite");
const writeReceipt = executeSelfEditMemoryTool(
  {
    action: "long_term_put",
    key: "preference:tone",
    value: { tone: "terse" },
    tags: ["preference", "profile"],
    reason: "User explicitly asked the agent to remember its preferred tone.",
    traceId: "trace-1",
    sessionId: "session-1",
    turnId: "turn-2"
  },
  {
    longTerm,
    policy: { allowedKeyPrefixes: ["preference:", "commitment:"], requiredTags: ["profile"] }
  }
);
console.log(writeReceipt.receipt_type); // self_edit_memory_receipt

const recall = new SqliteRecallStore("./data/recall.sqlite");
recall.add({
  id: "decision-1",
  text: "Use SQLite for local-first memory persistence.",
  importance: 0.8
});

const matches = recall.query("local memory storage", {
  weights: { semantic: 0.6, recency: 0.25, importance: 0.15 },
  halfLifeDays: 14
});
console.log(matches[0]?.score_components); // semantic/recency/importance breakdown
console.log(diagnoseRecallResults(matches, { query: "local memory storage" }).issues);
const recallContext = buildRecallContext(matches, { maxChars: 500, minScore: 0.2 });
console.log(renderRecallContext(recallContext));

const beforeSnapshot = buildGitMemorySnapshot([{ id: "decision", namespace: "decisions", text: "Use SQLite." }]);
const afterSnapshot = buildGitMemorySnapshot([{ id: "decision", namespace: "decisions", text: "Use SQLite with manifests." }]);
const diff = diffGitMemorySnapshots(beforeSnapshot.manifest, afterSnapshot.manifest);
console.log(formatGitMemorySnapshotDiff(diff, "memory export"));

const retention = planMemoryRetention([
  { id: "decision", namespace: "decisions", updatedAt: "2026-01-01T00:00:00Z", importance: 0.2 },
  { id: "profile", namespace: "profile", tags: ["core"], updatedAt: "2026-01-01T00:00:00Z" }
], { now: "2026-03-01T00:00:00Z", archiveAfterMs: 14 * 24 * 60 * 60 * 1000, lowImportanceThreshold: 0.3, protectedTags: ["core"] });
console.log(formatRetentionPlan(retention, "memory retention"));

const reflection = new ReflectionPipeline({ longTerm, recall });
reflection.run({
  traceId: "trace-1",
  sessionId: "session-1",
  transcript: [
    { role: "user", content: "Remember repeated URLs should use recall." },
    { role: "assistant", content: "We decided to query recall before fetching again." }
  ]
});

const sessions = new SessionStore("./data/sessions.sqlite");

// Save a session mid-flight (call again to checkpoint incrementally)
sessions.save({
  sessionId: "research-run-001",
  transcript: [
    { role: "user", content: "Research the x402 payment protocol." },
    { role: "assistant", content: "Fetching sources..." }
  ],
  state: { stage: "fetch", urls_visited: 3 },
  tags: ["research"],
  ttlMs: 7 * 24 * 60 * 60 * 1000
});

// Resume in a later session — pass transcript directly to the agent
const saved = sessions.resume("research-run-001");
if (saved) {
  // saved.transcript → prior context window
  // saved.state → workflow position, accumulated data, etc.
}

sessions.save({
  sessionId: "research-run-001-compressed",
  parentSessionId: "research-run-001",
  transcript: [{ role: "system", content: "Compressed context for next fire." }],
  state: { stage: "draft" }
});
const lineage = sessions.lineage("research-run-001-compressed");
console.log(lineage.map(session => session.sessionId)); // root → leaf, stopping at retention gaps
const resumeContext = buildSessionResumeContext(lineage, { maxChars: 800 });
console.log(renderSessionResumeContext(resumeContext));

// Specialists can update shared session state without rewriting transcript history.
const stateReceipt = sessions.writeState({
  sessionId: "research-run-001",
  set: { findings_count: 5, draft_ready: true },
  deleteKeys: ["scratch"],
  traceId: "trace-1",
  turnId: "turn-3",
  reason: "research specialist completed its handoff"
});
console.log(stateReceipt.receiptType); // session_state_write

const stateReport = validateSoulStateSnapshot(
  `---\nstate_schema:\n  draft: string\n  retry_count: number\n---\n`,
  { draft: "ready", retry_count: 0 },
  { allowUnknownKeys: false }
);
if (stateReport?.ok === false) {
  throw new Error(`Invalid state snapshot: ${stateReport.issues[0]?.message}`);
}
const stateSchema = parseSoulStateSchema(`---\nstate_schema:\n  draft: string\n  retry_count: number\n---\n`);
if (stateSchema) {
  const patchReport = validateStateWritePatch(
    stateSchema,
    { set: { retry_count: 1 }, deleteKeys: ["draft"] },
    { allowUnknownKeys: false }
  );
  console.log(patchReport.issues[0]?.code); // delete_required_key
}

const procedure = parseProceduralMemoryDocument(`# Debug Runbook\n\n## Problem\nA repeatable fix needs replayable steps.\n\n## Steps\n1. Reproduce the failure.\n2. Patch the smallest boundary.\n\n## Verification\n- npm run test -- memory\n`);
console.log(procedure.document?.summary);

const promotion = planMemoryPromotion({
  signal: "workflow_step_completed",
  workflowId: "research-to-build",
  stepId: "verify",
  stateSnapshot: { build_passed: true }
});
console.log(promotion.actions[0]?.key); // checkpoint:research-to-build:verify
```

## Session Resume

`SessionStore` implements the session-resume memory strategy from the Claude Agent SDK
(`research/2026-05-26-claude-agent-sdk.md`) and the session-lineage pattern from Hermes
research (`research/2026-05-16-nous-hermes.md`): full-history continuation for long-horizon
agents where re-establishing context from scratch on each invocation is expensive.

This is distinct from other memory primitives:

| Primitive | What it stores | What you get back |
| --- | --- | --- |
| `ShortTermMemory` | In-process KV | Loses when process exits |
| `LongTermMemoryStore` | Durable KV facts | Individual key lookups |
| `SqliteRecallStore` | Semantic search docs | Ranked similarity results |
| `ReflectionPipeline` | Transcript → summary | Summary, facts, decisions |
| **`SessionStore`** | **Full transcript + state** | **Full context for resumption** |

Use `SessionStore` when the agent needs to continue exactly where it stopped — same
transcript, same accumulated state — not reconstruct from summarized facts. Use
`parentSessionId` plus `lineage(sessionId)` when a session is compressed, forked, or handed
off: callers get the available root→leaf chain, and missing/expired ancestors become explicit
retention boundaries instead of hard failures.

## AI Coding Agent Guidance

When a user asks for an agent "with memory":

1. Add short-term memory for active turn state.
2. Add long-term SQLite records for durable facts, decisions, receipts, or checkpoints.
3. Add recall only when retrieval is needed.
4. Add reflection only when transcripts need summarization.
5. Add session store only when full-context resume (not summary reconstruction) is needed.
6. Include trace/session/turn ids in reflection calls.
7. Add eval goldens proving recall or persistence behavior.
8. Add failure tests for new persistence behavior.

Do not hide memory behind a global singleton. Do not store secrets. Do not describe local hash recall as high-quality semantic retrieval.

## Tier Promotion Triggers

State transitions between tiers happen on explicit conditions. Without declared triggers, agents silently accumulate state rather than synthesize it.

| Trigger | Action |
| --- | --- |
| User says "remember this" | `executeSelfEditMemoryTool({ action: "long_term_put", ... })` with appropriate tag and a reason |
| User revokes or corrects a remembered fact | `executeSelfEditMemoryTool({ action: "long_term_delete", ... })` or a replacement `long_term_put`, preserving the receipt |
| Session ends, goal achieved | `recall_add` session summary via reflection |
| Session ends, goal not achieved | `long_term_put` commitment record under `commitment:<id>` |
| In-context state block reaches ~80% capacity | Summarize in place; `recall_add` the full prior version |
| Deterministic workflow step completes | `long_term_put` checkpoint under `checkpoint:<workflow>:<step>` |
| Long-horizon agent pauses mid-task | `session_save` with full transcript + state snapshot; resume with `session_resume` |

See `souls/examples/tiered-memory-soul.md` for the labeled memory block pattern that accompanies this trigger table.

## Observability

Reflection emits JSONL telemetry through `JsonlMemoryTelemetrySink`:

```json
{"trace_id":"demo-reflect-001","session_id":"demo-session-001","turn_id":"turn-1","parent_turn_id":"turn-0","operation":"memory.reflect","latency_ms":1,"cost_usd":0,"ok":true}
```

Local deterministic summarization has zero model cost. Provider-backed reflection adapters must add real cost at the call site.

## Persisted Provenance

Long-term and recall records persist:

- `schema_version`
- `embedding_version`
- `reflection_version`
- `source_transcript_hash`
- `soul_version`
- `model_provider`
- `model_name`
- `generated_at`
- `reflection_strategy_version`

Provider and model metadata belongs in memory provenance or adapter config, not in the soul schema.

## Knowledge vs Memory

These two primitives answer different questions and must not be conflated:

| Concept | Who populates it | Changes between sessions? | Soulforge primitive |
| --- | --- | --- | --- |
| **Knowledge** | The operator (curated corpus: docs, policies, reference material) | No — static unless the operator updates it | Not a memory primitive — implement as a retrieval tool call |
| **Memory** | The agent (facts from user interactions) | Yes — accumulates over time | `long-term.ts`, `recall.ts`, `reflect.ts` |

**Knowledge retrieval is a tool call, not a memory query.** If your agent needs to answer from a static corpus (product documentation, legal policies, a research paper set), the right pattern is a `knowledge_query` tool that hits a vector store or search index maintained by the operator. Do not use `SqliteRecallStore` for this — it is designed for facts the agent accumulated from prior sessions, not for operator-curated content.

The practical difference: `SqliteRecallStore` is written by `ReflectionPipeline` from session transcripts. A knowledge store is written by an ingestion pipeline owned by the operator, not by the agent. If you find yourself writing to the knowledge store from agent code, you're mixing the concerns.

See `souls/examples/knowledge-grounded-soul.md` for a reference soul that maintains this boundary explicitly, including the required query order (knowledge → memory → reasoning) and source attribution in structured output.

This distinction is drawn from Agno's explicit Knowledge/Memory/Storage primitive separation (research: `research/2026-05-23-agno.md`).

## Recall Backend Boundary

`HashEmbeddingBackend` is deterministic replay infrastructure. It proves lifecycle, persistence, and interface shape locally without API keys. It is not high-quality semantic retrieval.

The backend boundary is `EmbeddingBackend` plus `SqliteRecallStore.add/query`. Higher-quality semantic backends should implement that boundary without changing souls or agent endpoint contracts.

## Composite Recall Scoring

Recall ranking now uses the CrewAI-inspired composite from `research/2026-05-22-crewai.md` for every backend, including the deterministic hash backend. Results include both normalized weights and score components so evals can explain why a memory surfaced.

```ts
const results = recall.query("payment policy", {
  limit: 3,
  weights: { semantic: 0.6, recency: 0.25, importance: 0.15 },
  halfLifeDays: 14
});

console.log(results[0]?.score_components);
// { semantic: 0.82, recency: 0.95, importance: 0.8 }
```

Formula:

```
score = w_sem * similarity + w_rec * recency_decay(age_ms) + w_imp * importance
```

Where:
- `similarity` — cosine similarity between query embedding and stored embedding (0–1)
- `recency_decay(age_ms)` — exponential half-life decay. A memory from one day ago should score higher than the same memory from one month ago.
- `importance` — a scalar (0–1) assigned by the agent or reflection pipeline at write time, reflecting how consequential the memory was

Defaults: `w_sem = 0.6`, `w_rec = 0.3`, `w_imp = 0.1`, `halfLifeDays = 7`. Query weights are normalized automatically and rejected if all are zero or any value is negative.

Run the focused demo:

```bash
npx tsx memory/examples/composite-recall.ts
```

This pattern is drawn from CrewAI's v2 unified memory system (research: `research/2026-05-22-crewai.md`).

## Failure Behavior

- Missing database parent directories throw before SQLite opens.
- Corrupt SQLite databases surface the SQLite error.
- Expired TTL entries are removed on read and excluded from normal lists.
- Empty transcripts and blank transcript turns are rejected.
- Invalid tags are rejected; tags must use lowercase letters, numbers, dots, or dashes.
- Reflection emits failed telemetry when persistence or recall writes throw.
- Duplicate long-term keys update the existing record instead of creating a second row.
- Long-term values must be JSON-serializable.

## Naming

| Artifact | Convention |
| --- | --- |
| Long-term key | `<kind>:<stable-id>` |
| Reflection key | `reflection:<session-id>` |
| Tags | lowercase, digits, dots, dashes |
| SQLite files | `long-term.sqlite`, `recall.sqlite` |
| Telemetry | `memory-events.jsonl` |
