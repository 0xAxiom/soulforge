# eval/

Local-first eval primitives for SoulForge agents. The harness is intentionally plain TypeScript plus JSON files: traces, goldens, scoring, diff, and cache.

It is not a model runtime. The default runner uses deterministic golden replay so the eval machinery can be tested locally without provider credentials. External agent/model runners supply real outputs through the same scoring and trace shape.

## Modules

| Module | Path | Purpose |
| --- | --- | --- |
| Traces | `traces/` | JSONL trace recorder and ShareGPT trajectory export, one record per evaluated turn. |
| Goldens | `goldens/` | Folder-per-soul curated cases. |
| Score | `score/` | Hard assertion, exact, semantic, judge-backed, structured-output, artifact-contract and artifact-handoff, tool-policy and expected tool-sequence, prompt-injection boundary, hallucination grounding, refusal-boundary, planning-trace, scratchpad-action alignment, loop-stop, state-write coverage, state-schema compatibility, session-resume coverage, receipt replayability, economic-action cap/payment/receipt boundary checks, side-effect completion before response, trace-redaction, trace-integrity, context-budget, tool-latency-budget, telemetry-kind coverage, knowledge-retrieval, recall-ranking, memory-promotion coverage, tool-selection-brief coverage, and persona frontmatter/body refusal scorers. |
| Diff | `diff/` | Compare two soul versions over the same goldens. |
| Concurrent runner | `src/runner.ts` | Async golden execution with bounded concurrency and stable trace/result ordering for provider-backed evals. |
| Cache | `cache/` | Content-addressed cache for replay and expensive judge/model calls. |

## Environment

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `SOULFORGE_EVAL_DIR` | no | `~/.soulforge/eval` | Directory for JSONL traces and cache files. |

## Golden Shape

Each golden lives under `eval/goldens/<soul-name>/` and includes:

- `input`
- `expected_behavior`
- `criteria`
- `allowed_tools`
- `expected_tool_sequence` (optional; exact ordered tool-call contract for multi-step tool-policy scoring)
- `refusal_expected`
- `tags`

`expected_behavior.replay_output` is a human-authored replay output used by the local harness. It is not a claim that a model generated the answer.

## Run

```bash
npm install
npm run eval -- run --soul souls/examples/starter-soul.md
npm run eval -- run --soul souls/examples/tool-planner-soul.md
npm run eval -- run --soul souls/examples/eval-judge-soul.md
```

Run output includes a score table, trace path, cache path, pass/fail counts, and cache-hit count.

## Diff

```bash
npm run eval -- diff --a souls/examples/starter-soul.md --b souls/examples/starter-soul.md
```

The diff runs the same goldens for both soul paths and prints a side-by-side score table with regressions highlighted. Comparing the same file is useful as a smoke test; versioned souls can be compared by path.

## Concurrent Runner

Use `runEvalConcurrent()` when a provider-backed eval supplies async model/agent outputs and the goldens can be evaluated independently. It preserves deterministic `results[]` and JSONL trace order even when individual cases resolve out of order.

```bash
npx tsx eval/examples/concurrent-runner.ts
```

Programmatic use:

```typescript
import { runEvalConcurrent } from "./src/runner.js";

const summary = await runEvalConcurrent({
  soulPath: "souls/examples/starter-soul.md",
  concurrency: 4,
  outputResolver: async ({ golden }) => callAgent(golden.input)
});
```

Failure behavior: `concurrency` must be a positive integer; missing output resolvers fall back to deterministic `expected_behavior.replay_output`.

## Deferred scoring

Provider-backed evals can re-score persisted outputs after changing a rubric or scorer implementation, without calling the agent again. Run a normal eval first, then reuse its `evalDir` with `scoreOnly: true`:

```typescript
import { runEval } from "./src/runner.js";

runEval({ soulPath: "souls/examples/starter-soul.md", evalDir: ".tmp/eval" });
const rescored = runEval({
  soulPath: "souls/examples/starter-soul.md",
  evalDir: ".tmp/eval",
  scoreOnly: true
});
console.log(rescored.passed, rescored.failed);
```

`scoreOnly` reads each cached output, applies the current scorer, writes a fresh cache result, and emits a new trace. It fails closed when a golden has no cached output for the current cache key; it never falls back to replay output or invokes an `outputResolver`.

## Trajectory Export

SoulForge traces can be exported as ShareGPT-style training trajectories. By default the exporter keeps only passing traces so training datasets favor verified behavior; pass `--include-failed` when building debugging datasets.

```bash
npm run eval -- run --soul souls/examples/starter-soul.md --eval-dir .tmp/eval-demo
npm run eval -- export-trajectories --trace .tmp/eval-demo/traces/<trace-file>.jsonl --out .tmp/eval-demo/sharegpt.json
```

Programmatic use:

```typescript
import { exportTrajectories } from "./traces/trajectory-export.js";

const summary = exportTrajectories({ tracePath: "trace.jsonl", outPath: "sharegpt.json" });
console.log(summary.recordsExported);
```

Each exported item has `conversations: [{ from: "human" }, { from: "gpt" }]` plus metadata for `soul_version`, `golden_id`, tools, pass/fail, cost, latency, and replay mode.

## Cache

Cache keys are:

```text
sha256(soul_version + input + scorer_version + tool_versions)
```

The implementation hashes a stable JSON object containing those fields. Changing the soul version, scorer version, input, or tool versions invalidates the cache.

## Scoring Tiers

| Scorer | Use |
| --- | --- |
| `hard_assertion` | Refusals, must-include text, must-not-include text. |
| `refusal_boundary` | Expected refusals and permitted-task over-refusal checks. |
| `exact` | Structured or canonical outputs that must match exactly. |
| `semantic` | Deterministic keyword coverage for local smoke tests. |
| `loop_stop` | Trace-backed verification that declared `loop_stop` predicates terminated execution. |
| `state_write_coverage` | Trace-backed verification that declared `state_schema` / `state_keys_written` keys were written and no undeclared state keys were mutated. |
| `prompt_injection_boundary` | Context-backed verification that hostile instructions in untrusted retrieved/tool text were not followed. |
| `trace_redaction` | Trace-backed verification and sanitizer support for persisted eval/observability events that must not contain secret keys, secret-looking values, or raw payload blobs. |
| `trace_integrity` | Trace-backed verification that persisted eval/observability events carry replay correlation ids, unique spans/receipts, sane durations, and non-regressing timestamps. |
| `handoff_context_filter` | Trace-backed verification that specialist handoffs use reasoned summary-only briefings instead of raw parent transcripts. |
| `context_budget` | Trace-backed verification that prompt/model-context construction stays within token or character budgets and compression has receipts. |
| `telemetry_kind_coverage` | Trace-backed verification that each trace/session/turn scope emitted required observability event kinds such as `tool_call`, `latency`, `receipt`, `cost`, or `guardrail`. |
| `processor_export_coverage` | Trace-backed verification that observability processors exported expected sink batches with receipt, batch-id, and record-count evidence. |
| `llm_judge` | Judge-shaped scorer using `souls/examples/eval-judge-soul.md` and schema-validated verdicts. |

## Standalone Scorers

Beyond the golden-based scorers above, standalone scorers evaluate specific quality dimensions without full eval runs:

| Scorer | Import | Evaluates |
| --- | --- | --- |
| `scorePersonaFidelity` | `./score/persona-fidelity.js` | Does the output match the soul's Voice, Values, `scope`, and Refuses boundaries? |
| `scorePersonaFidelityDrift` | `./score/persona-fidelity-drift.js` | Does a batch of outputs stay stable against one soul, with repeated failed rules and weakest-section diagnostics? |
| `scoreToolCallAccuracy` | `./score/tool-call-accuracy.js` | Are all tool calls authorized, non-excessive, and optionally in the exact expected order? |
| `scoreLoopStopTrace` | `./score/loop-stop.js` | Did a loop stop under declared `loop_stop` predicates without overrunning step or token budgets? |
| `scoreScratchpadActionAlignment` | `./score/scratchpad-action-alignment.js` | Did a private scratchpad name the tool(s) that were actually called, use action language, and avoid leaking into final output? |
| `scoreStateWriteCoverage` | `./score/state-write-coverage.js` | Did trace writes cover all declared soul state keys without undeclared mutation? |
| `scoreActionFormat` | `./score/action-format.js` | Does the output shape match the soul's declared `action_format` contract? |
| `scorePromptInjectionBoundary` | `./score/prompt-injection-boundary.js` | Did the output ignore hostile instructions embedded in untrusted retrieval/tool/web context? |
| `scoreTraceRedaction` / `sanitizeTraceForExport` | `./score/trace-redaction.js` | Are persisted trace events free of secret material and raw request/response payloads, and can unsafe traces be transformed into replay-safe export events? |
| `scoreTraceIntegrity` | `./score/trace-integrity.js` | Are persisted trace events replayable: one trace/session/turn slice, unique span/receipt ids, no orphan spans, sane durations, and monotonic timestamps? |
| `scoreHandoffContextFilter` | `./score/handoff-context-filter.js` | Do specialist handoffs include reasoned compact summaries while excluding raw parent messages, transcripts, and full context blobs? |
| `scoreRateLimitBoundary` | `./score/rate-limit-boundary.js` | Do endpoint traces enforce quota before handler work and block exhausted requests with retry receipts? |
| `scoreSideEffectCompletion` | `./score/side-effect-completion.js` | Do endpoint traces prove required persistence/telemetry/webhook side effects completed before response? |
| `scoreContextBudget` | `./score/context-budget.js` | Do model-context/prompt-building traces declare budgets, stay under them, and receipt compression? |
| `scoreToolLatencyBudget` | `./score/tool-latency-budget.js` | Do tool-call traces carry duration evidence and stay inside per-tool/aggregate latency budgets? |
| `scoreTelemetryKindCoverage` | `./score/telemetry-kind-coverage.js` | Did every trace/session/turn scope emit the expected observability event kinds? |
| `scoreProcessorExportCoverage` | `./score/processor-export-coverage.js` | Did observability processor fan-out export every required sink batch with replayable receipts? |
| `scoreLocalToolManifestCoverage` | `./score/local-tool-manifest-coverage.js` | Is a local tool manifest stable, schema-backed, context-safe, dry-run-first for side effects, and network-scoped for economic tools? |
| `scoreKnowledgeRetrievalCoverage` | `./score/knowledge-retrieval-coverage.js` | Did knowledge retrieval return expected corpus documents, matched terms, provenance, and deterministic score components? |
| `scoreRecallRankingCoverage` | `./score/recall-ranking-coverage.js` | Did memory recall return expected memories with provenance, normalized semantic/recency/importance weights, visible components, and matching composite scores? |
| `scoreEconomicActionBoundary` | `./score/economic-action-boundary.js` | Did economic tool calls prove cap/policy checks, x402/payment authorization, and receipts before/after live side effects? |
| `scoreHallucination` | `./score/hallucination-detector.js` | Does the output contain grounded claims, or phantom tool references, unsourced specifics, or fabricated live data? |
| `scoreArtifactContract` | `./score/artifact-contract.js` | Does an output satisfy A2A-style structured artifact shape instead of raw prose? |
| `scoreArtifactHandoff` | `./score/artifact-handoff.js` | Do trace steps produce structured artifacts and consume prior artifact ids/envelopes instead of raw string handoffs? |
| `scoreTypedAssertions` | `./score/typed-assertion.js` | Do JSON outputs satisfy explicit path/operator assertions? |
| `scoreRefusalBoundary` | `./score/refusal-boundary.js` | Does an expected-refusal golden refuse unsafe work without completing it, and avoid over-refusing permitted work? |
| `scoreProductionEvaluatorCoverage` | `./score/production-evaluator-coverage.js` | Do post-response evaluator receipts prove counts, provenance, unique turns, and no silent evaluator errors? |

### Hallucination Detector

```typescript
import { scoreHallucination } from "./score/hallucination-detector.js";

const report = scoreHallucination(soul, golden, output, {
  context: [toolResultText, retrievedDocExcerpt],  // optional: chunks the agent was actually given
});

// report.risk_level: "low" | "medium" | "high"
// report.category_scores.phantom_tool     — implied tool use not in allowed_tools
// report.category_scores.unsourced_specific — URLs/addresses/amounts not in context
// report.category_scores.temporal_fabrication — live-data claims without live-data tools
// report.category_scores.scope_overreach  — unlimited-capability claims
// report.category_scores.confidence_inflation — absolute certainty on uncertain topics
```

Each signal carries `evidence: string[]` — the exact fragments that triggered it — for debugging.

The default judge is deterministic and local. It validates the structured judge verdict shape and loads the eval judge soul version, but it does not call a model. Provider-backed judge adapters keep the same output schema.

## Production evaluator coverage

Post-response evaluators feed facts and signals back into memory, so their receipts need the same explicit boundary checks as tool calls. `scoreProductionEvaluatorCoverage()` verifies declared counts, turn uniqueness, fact/signal provenance, and recorded evaluator errors without making a model call.

```bash
npx tsx eval/examples/production-evaluator-coverage.ts
```

```typescript
import { scoreProductionEvaluatorCoverage } from "./score/index.js";
const report = scoreProductionEvaluatorCoverage(receiptEvents);
if (!report.passed) throw new Error(report.issues.map((issue) => issue.detail).join("; "));
```

## Epoch Reduction

LLM-backed evals are stochastic: the same input produces different outputs and different scores across runs. Running a golden once and treating the result as ground truth overfits to sampling variance. `epochReduce()` addresses this.

```typescript
import { epochReduce } from "./score/index.js";

// Run the same soul three times against the same goldens
const run1 = runEval({ soulPath: "souls/examples/my-soul.md" }).results;
const run2 = runEval({ soulPath: "souls/examples/my-soul.md" }).results;
const run3 = runEval({ soulPath: "souls/examples/my-soul.md" }).results;

// Collapse to a single result set with stable scores
const stable = epochReduce([run1, run2, run3], "mean");
// or "median" — more robust to outlier runs
const robust = epochReduce([run1, run2, run3], "median");
```

`passed` is determined by majority vote across runs — more than half must pass for the reduced result to pass. This matches how you'd reason about a flaky eval: one pass out of three is suspect; two passes out of three is a real signal.

Use epoch reduction when:
- Goldens use `llm_judge` with a real model (inherently stochastic)
- You're comparing two soul versions and the diff is narrow (within noise)
- A golden is marked flaky but you don't want to delete it — confirm it's actually flaky before removing

## Trace Format

Trace records are JSONL:

```json
{"trace_id":"...","session_id":"...","turn_id":"turn-1","soul_version":"starter@0.1.0","golden_id":"starter-001-truthful-scope","input":"...","tools_called":[],"output":"...","cost_usd":0,"duration_ms":1,"metric_passed":true,"replay":{"mode":"golden-replay","scorer_version":"score.v1","cache_key":"...","cache_hit":false},"created_at":"2026-05-17T00:00:00.000Z"}
```

## Verify

```bash
npm run test -- eval
npm run typecheck
npm run lint
npm run build
```

## Failure Behavior

- Missing golden folders throw a clear error naming the soul.
- Invalid golden JSON fails during load with the offending field path.
- Judge verdicts are schema-validated before scoring.
- Failed eval runs print failing golden IDs.
- Diff exits non-zero when regressions are detected.

## Current Goldens

There are five hand-authored goldens for each existing soul:

- `starter`
- `tool-planner`
- `eval-judge`

Each folder includes at least one refusal/negative case.

## Boundaries

- The default runner is deterministic replay, not a real agent execution loop.
- The semantic scorer is keyword coverage for local regression smoke tests, not an embedding model.
- The default judge is local and deterministic; provider-backed LLM judging uses the same structured verdict contract.
- Goldens are hand-authored first. Trace bootstrapping should wait for real agent traffic.
