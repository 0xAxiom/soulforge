# observability/

Local-first observability primitives for SoulForge agents. The default sink is append-only JSONL so agents can run on localhost without dashboards, cloud collectors, or managed infrastructure.

## Modules

| Module | Path | Purpose |
| --- | --- | --- |
| JSONL sink | `src/jsonl.ts` | Writes and reads local event files. |
| Sink processors | `src/sink-processor.ts` | Wraps a primary sink with pluggable event processors and batch exporters. |
| Cost ledger | `src/cost.ts` | Records token, model, x402, or USDC costs. |
| Cost attribution | `src/cost-attribution.ts` | Groups cost events by name, tool, soul version, session, or trace to find spend drivers. |
| Latency | `src/latency.ts` | Records latency events and computes percentiles. |
| Latency dashboard | `src/latency-dashboard.ts` | Groups latency by tool, soul, session, trace, or event name with p50/p95/p99, failures, and SLO violations. |
| Latency regression | `src/latency-regression.ts` | Compares a recent latency window against a prior baseline and flags p95 regressions by standard operator dimensions. |
| Errors | `src/errors.ts` | Groups failures by tool, soul version, upstream, and class. |
| Error dashboard | `src/error-dashboard.ts` | Computes failure rates by tool, soul, session, trace, or event name with top error classes. |
| Report | `src/report.ts` | Combines cost + latency + errors into a `SessionReport`. |
| CLI | `cli.ts` | Reads a JSONL file and prints a human-readable report. |
| Trace viewer | `trace-viewer.ts` | Renders events as a trace tree grouped by trace → session → turn. |
| Trace timeline | `src/trace-timeline.ts` | Reduces raw events into ordered per-trace timelines with gaps, totals, failures, and orphan parent-turn warnings. |
| Trace sequence | `src/trace-sequence.ts` | Renders trace telemetry as Mermaid sequence diagrams for reports and handoffs. |
| Critical path | `src/critical-path.ts` | Finds the slowest parent→child timed span chain per trace so operators can see where a run actually spent time. |
| Trace integrity | `src/trace-integrity.ts` | Audits JSONL batches for replay-breaking trace defects: missing trace/session/turn IDs, malformed timestamps, orphan parent turns, receipt linkage gaps, and duplicate receipt IDs. |
| Span hierarchy | `src/span-hierarchy.ts` | Audits trace → agent → generation/tool/handoff/guardrail span parentage so OpenAI-style tracing exports remain replayable. |
| Retry storms | `src/retry-storm.ts` | Detects repeated failed tool/error attempts by name, tool, trace, or session before retry loops become budget fires. |
| Heartbeats | `src/heartbeat.ts` | Audits expected telemetry streams for fresh, stale, missing, and malformed-event status. |
| Budget | `src/budget.ts` | Spending cap watcher and `BudgetGuard` sink that warns or blocks over-budget sessions. |
| Burn rate | `src/burn-rate.ts` | Forecasts budget exhaustion from recent cost telemetry. |
| Cost anomaly detector | `src/cost-anomaly.ts` | Flags unusually expensive cost events/buckets against a deterministic baseline and floor. |
| Cost trend | `src/cost-trend.ts` | Compares current spend against the previous matched window by tool, soul, session, trace, or event name. |
| Turn cost | `src/turn-cost.ts` | Groups cost telemetry by trace/session/turn and flags over-budget turns. |
| Receipt completeness | `src/receipt-completeness.ts` | Audits economic actions for matching receipt telemetry and required receipt fields. |
| Receipt latency | `src/receipt-latency.ts` | Measures delay from economic tool calls to matching receipt events and flags late or missing receipts. |
| Session health | `src/session-health.ts` | Summarizes per-session failures, p95 latency, SLO violations, and spend into an operator health score. |
| Tool coverage | `src/tool-coverage.ts` | Audits expected tool-call telemetry so operators can see missing, failed, and unexpected tool usage before replay. |
| Tool latency budgets | `src/tool-latency-budget.ts` | Checks per-tool latency budgets with p50/p95/max timing, over-budget call counts, missing-call detection, and untimed-call warnings. |
| Telemetry coverage | `src/telemetry-coverage.ts` | Audits trace/session scopes for required observability event kinds before an operator trusts replay completeness. |
| Guardrail coverage | `src/guardrail-coverage.ts` | Audits guardrail telemetry against expected safety checks, block receipts, malformed events, and missing enforcement. |
| Throughput dashboard | `src/throughput-dashboard.ts` | Counts event volume, success/failure rates, and per-minute throughput by standard operator dimensions. |
| Idle gap audit | `src/idle-gap-audit.ts` | Finds long quiet gaps between trace events so stalled runs and missing receipts do not hide inside otherwise healthy telemetry. |
| Availability SLO | `src/availability-slo.ts` | Computes success-rate and latency-SLO status plus error-budget remaining by standard operator dimensions. |
| Error budget burn | `src/error-budget-burn.ts` | Compares short and long failure windows against an availability error budget and ranks paging/watch buckets by burn rate. |
| Cost per success | `src/cost-per-success.ts` | Ranks spend against successful outcome counts so operators can spot paid loops with zero useful receipts. |
| Model usage | `src/model-usage.ts` | Summarizes prompt, completion, reasoning, cached-input tokens, and model-call cost by model, provider, session, trace, or soul. |
| Model cache efficiency | `src/model-cache-efficiency.ts` | Ranks uncached prompt pressure and cache hit rates by model, provider, session, trace, or soul. |
| Token pressure | `src/token-pressure.ts` | Flags model calls nearing context-window limits from prompt and reserved-output telemetry. |
| Output efficiency | `src/output-efficiency.ts` | Ranks paid model calls by cost per output token and catches zero-output spend. |
| Model I/O ratio | `src/model-io-ratio.ts` | Compares prompt/input tokens against completion/reasoning output so operators can find prompt-heavy or paid input-only calls. |
| Model stop reasons | `src/model-stop-reasons.ts` | Summarizes provider finish/stop reasons and flags truncation, content-filter, tool-call, unknown, and malformed stop telemetry. |
| Model fallbacks | `src/model-fallbacks.ts` | Summarizes model fallback routing by source, target, source→target route, provider, session, trace, or soul so operators can see backup-model pressure and failures. |
| Model policy | `src/model-policy.ts` | Audits model-call telemetry against explicit allowed/denied model and required-upstream policies before shadow routers or expensive models drift unnoticed. |
| Model routing budget | `src/model-routing-budget.ts` | Audits subagent role/name model allocation against per-role allowed-model and per-call cost budgets. |
| Compaction boundary | `src/compaction-boundary.ts` | Audits context-compaction telemetry for matching memory checkpoint receipts before session resume relies on lossy summaries. |
| Handoff quality | `src/handoff-quality.ts` | Summarizes `kind: "handoff"` telemetry by source→target route, success/failure rate, briefing/receipt gaps, and average cost. |

## Event contract

Every event includes:

- `trace_id`
- optional `span_id` / `parent_span_id` for trace hierarchy (`trace`, `agent`, `generation`, `tool_call`, `handoff`, `guardrail`)
- `kind`
- `name`
- `ok`
- `at`

Use `session_id`, `turn_id`, `parent_turn_id`, `span_id`, `parent_span_id`, `soul_version`, `tool`, and `upstream` whenever available.

## Span hierarchy

Use `auditSpanHierarchy` when JSONL events include OpenAI-style span nesting and operators need to prove trace → agent → generation/tool/handoff/guardrail parentage before replay or export:

```ts
import { auditSpanHierarchy, formatSpanHierarchy } from "./src/index.js";

const report = auditSpanHierarchy(events, { requireRootTraceSpan: true });
console.log(formatSpanHierarchy(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/span-hierarchy.ts
```

Failure behavior: span events (`trace`, `agent`, `generation`, `tool_call`, `handoff`, `guardrail`) fail closed when missing `span_id`; orphan parents, cross-trace parents, self-parenting, and cycles are errors. Missing root trace spans are warnings when explicitly required.

## Compaction boundary

Use `auditCompactionBoundaries` when a runtime compacts model context and operators need proof that a durable memory checkpoint landed before resume depends on a lossy summary:

```ts
import { auditCompactionBoundaries, formatCompactionBoundaries } from "./src/index.js";

const report = auditCompactionBoundaries(events, { maxCheckpointDelayMs: 10_000 });
console.log(formatCompactionBoundaries(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/compaction-boundary.ts
```

Failure behavior: compaction events without `attributes.compaction_id` are malformed errors, missing later checkpoint receipts fail closed, late checkpoints warn, and orphan checkpoint receipts warn without fabricating coverage.

## Default path

```text
~/.soulforge/obs/YYYY-MM-DD.jsonl
```

Override with:

```bash
SOULFORGE_OBS_DIR=.soulforge/obs
```

## Example
```ts
import { CostLedger, JsonlObservabilitySink, LatencyRecorder } from "./src/index.js";

const sink = new JsonlObservabilitySink();
new CostLedger(sink).record({ trace_id: "trace-1", name: "x402.payment", cost_usd: 0.01 });
new LatencyRecorder(sink).record({ trace_id: "trace-1", name: "agent.turn", duration_ms: 42 });
```

## Sink processors

Use `ProcessedObservabilitySink` when JSONL should remain the primary local receipt but the same events also need to feed a webhook, vendor exporter, or in-process reducer. Processors implement `onEvent(event)` and `flush()`; the batching helper calls an exporter when a batch reaches `maxBatchSize` or when flushed.

```ts
import { BatchingSinkProcessor, JsonlObservabilitySink, ProcessedObservabilitySink } from "./src/index.js";

const exporter = new BatchingSinkProcessor((events) => {
  // send events to a secondary collector without changing the JSONL sink
  console.log(events.length);
});
const sink = new ProcessedObservabilitySink(new JsonlObservabilitySink(), [exporter]);
sink.emit({ trace_id: "trace-1", kind: "tool_call", name: "agent.tool", ok: true, at: new Date().toISOString() });
sink.flush();
```

Runnable demo:

```bash
npx tsx observability/examples/sink-processor.ts
```

Failure behavior: the primary sink records first. Processor failures throw by default after the local receipt is written; set `processorFailureMode: "continue"` to preserve optional secondary exporters and inspect `sink.errors()` later.

## Cost attribution

Use `attributeCosts` when a cost ledger is no longer enough and you need to answer which tool, soul, session, or trace is driving spend:

```ts
import { attributeCosts, formatCostAttribution } from "./src/index.js";

const report = attributeCosts(events, { dimension: "tool", limit: 5 });
console.log(formatCostAttribution(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/cost-attribution.ts
```

Failure behavior: invalid limits throw synchronously; malformed `usdc_amount` values are treated as zero so a single bad upstream receipt does not break daily reporting.

## Cost trend

Use `buildCostTrendReport` when spend is within budget but changing direction and you need a compact current-vs-previous window comparison before chasing anomalies:
```ts
import { buildCostTrendReport, formatCostTrendReport } from "./src/index.js";

const report = buildCostTrendReport(events, {
  dimension: "tool",
  windowMs: 60 * 60 * 1000,
  limit: 5
});
console.log(formatCostTrendReport(report, "last hour"));
```

Runnable demo:

```bash
npx tsx observability/examples/cost-trend.ts
```

Failure behavior: invalid clocks, non-positive windows, bad limits, and negative cost floors throw synchronously; malformed timestamps and zero/invalid cost events are counted and skipped so one bad receipt does not hide the trend.

## Tool latency budgets

Use `auditToolLatencyBudgets` when an endpoint already emits tool-call telemetry but operators need named latency budgets per tool, not just aggregate SLOs:

```ts
import { auditToolLatencyBudgets, formatToolLatencyBudgets } from "./src/index.js";

const report = auditToolLatencyBudgets(events, [
  { tool: "wallet-profiler", budgetMs: 150 },
  { tool: "registry-scanner", budgetMs: 300 }
]);
console.log(formatToolLatencyBudgets(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/tool-latency-budget.ts
```

Failure behavior: duplicate tool budgets, invalid limits, negative budgets, and invalid minimum-call counts throw synchronously. Untimed tool calls are counted separately so missing `duration_ms` cannot masquerade as healthy latency.

## Latency dashboard

Use `buildLatencyDashboard` when raw latency percentiles are not enough and you need the slowest tools, sessions, souls, or traces with an explicit service-level objective:
```ts
import { buildLatencyDashboard, formatLatencyDashboard } from "./src/index.js";

const report = buildLatencyDashboard(events, {
  dimension: "tool",
  sloMs: 250,
  limit: 5
});
console.log(formatLatencyDashboard(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/latency-dashboard.ts
```

Failure behavior: invalid limits or negative SLO thresholds throw synchronously; malformed latency events are skipped so one bad upstream event does not break reporting.

## Latency regression

Use `detectLatencyRegressions` when the latency dashboard tells you a surface is slow but you need to know whether it got worse in the last window compared with a prior baseline:
```ts
import { detectLatencyRegressions, formatLatencyRegressions } from "./src/index.js";

const report = detectLatencyRegressions(events, {
  dimension: "tool",
  recentWindowMs: 60 * 60 * 1000,
  baselineWindowMs: 6 * 60 * 60 * 1000,
  thresholdRatio: 2,
  minDeltaMs: 100
});
console.log(formatLatencyRegressions(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/latency-regression.ts
```

Failure behavior: invalid windows, thresholds, sample counts, or limits throw synchronously; malformed timestamps are counted and excluded from window comparison so bad clocks do not create fake regressions.

## Error dashboard

Use `buildErrorDashboard` when error grouping is not enough and you need failure-rate denominators by tool, soul, session, trace, or event name:

```ts
import { buildErrorDashboard, formatErrorDashboard } from "./src/index.js";

const report = buildErrorDashboard(events, {
  dimension: "tool",
  limit: 5
});
console.log(formatErrorDashboard(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/error-dashboard.ts
```

Failure behavior: invalid limits throw synchronously; `kind: "error"` events without an error payload are counted as `unknown_error`, and non-error events with `ok: false` are counted as `failed_event` so silent failures still affect the rate.

## Error budget burn

Use `buildErrorBudgetBurnReport` when an availability SLO is breached or drifting and operators need alert-oriented burn-rate math, not just remaining budget. It compares a short detection window and a longer confirmation window against the allowed error rate from `targetSuccessRate`.

```ts
import { buildErrorBudgetBurnReport, formatErrorBudgetBurnReport } from "./src/index.js";

const report = buildErrorBudgetBurnReport(events, {
  dimension: "tool",
  targetSuccessRate: 0.99,
  pageBurnRate: 14.4,
  watchBurnRate: 2
});
console.log(formatErrorBudgetBurnReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/error-budget-burn.ts
```

Failure behavior: invalid windows, impossible SLOs, and inverted watch/page thresholds throw synchronously; malformed timestamps and outside-window events are counted separately so bad clocks cannot create fake burn.

## Budget burn rate

Use `forecastBurnRate` when the current budget status is not enough and you need to know whether recent spend velocity will exhaust a cap:

```ts
import { forecastBurnRate, formatBurnRate } from "./src/index.js";

const report = forecastBurnRate(events, 10, {
  windowHours: 6,
  now: new Date()
});
console.log(formatBurnRate(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/burn-rate.ts
```

Failure behavior: invalid windows throw synchronously; malformed event timestamps are excluded from the rolling forecast but still count toward total spend so bad clocks do not hide budget usage.

## Cost anomaly detector

Use `detectCostAnomalies` when aggregate spend is acceptable but one tool, trace, session, soul version, or event name may be hiding an unusually expensive call. The reducer computes a deterministic per-event baseline, applies a multiplier plus optional minimum-dollar floor, and preserves aggregate anomaly counts when output is limited.

```ts
import { detectCostAnomalies, formatCostAnomalies } from "./src/index.js";

const report = detectCostAnomalies(events, {
  dimension: "tool",
  thresholdMultiplier: 2,
  minCostUsd: 0.02
});
console.log(formatCostAnomalies(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/cost-anomaly.ts
```

Failure behavior: invalid thresholds, floors, or limits throw synchronously; non-cost, zero-cost, and malformed cost events are ignored so one bad telemetry record does not create a false spike.

## Turn cost tracker

Use `buildTurnCostReport` when aggregate spend is not enough and operators need to find the expensive agent turns inside a trace:

```ts
import { buildTurnCostReport, formatTurnCostReport } from "./src/index.js";

const report = buildTurnCostReport(events, {
  budgetUsd: 0.025,
  limit: 5
});
console.log(formatTurnCostReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/turn-cost.ts
```

Failure behavior: invalid budgets or limits throw synchronously; zero-cost events are skipped; missing `session_id` or `turn_id` values are grouped under stable `unknown-*` labels instead of disappearing.

## Receipt completeness

Use `auditReceiptCompleteness` when an economic action must be paired with a replayable receipt. It treats cost events, events with `usdc_amount`, and configured economic tool calls as actions, then checks for a matching `kind: "receipt"` event with `receipt_id`, `idempotency_key`, and `network` attributes.

```ts
import { auditReceiptCompleteness, formatReceiptCompleteness } from "./src/index.js";

const report = auditReceiptCompleteness(events, {
  economicTools: ["bankr", "tool-registry"]
});
console.log(formatReceiptCompleteness(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/receipt-completeness.ts
```

Failure behavior: invalid thresholds throw synchronously; malformed receipt fields are reported as structured issues while still separately measuring whether each action had any matching receipt.

## Receipt latency

Use `auditReceiptLatency` when a paid or otherwise economic action needs a receipt quickly enough for serverless replay safety. It matches economic `tool_call` events to later `kind: "receipt"` events by `receipt_id` or `idempotency_key`, then flags missing or late receipts.

```ts
import { auditReceiptLatency, formatReceiptLatency } from "./src/index.js";

const report = auditReceiptLatency(events, {
  budgetMs: 500,
  economicToolNames: ["bankr", "x402-charge"]
});
console.log(formatReceiptLatency(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/receipt-latency.ts
```

Failure behavior: invalid budgets or limits throw synchronously; malformed timestamps are ignored rather than manufacturing receipt timing, and unmatched economic actions are reported as missing receipts.

## Session health

Use `buildSessionHealthReport` when individual cost/error/latency dashboards are too granular and operators need the worst sessions first:

```ts
import { buildSessionHealthReport, formatSessionHealth } from "./src/index.js";

const report = buildSessionHealthReport(events, {
  latencySloMs: 1_000,
  budgetUsd: 0.015,
  limit: 5
});
console.log(formatSessionHealth(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/session-health.ts
```

Failure behavior: invalid SLO, budget, or limit values throw synchronously; missing session IDs are grouped under `unknown-session`; malformed or negative costs/latencies are ignored instead of manufacturing health penalties.

## Tool coverage

Use `auditToolCoverage` when a replay claims an agent executed its required capabilities but raw JSONL needs a deterministic verdict. It compares expected tools against `tool_call` telemetry, separates missing tools from observed failed calls, and surfaces unexpected tools without hiding expected coverage counts.

```ts
import { auditToolCoverage, formatToolCoverage } from "./src/index.js";

const report = auditToolCoverage(events, [
  "wallet-profiler",
  { tool: "registry-scanner", minCalls: 1 }
]);
console.log(formatToolCoverage(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/tool-coverage.ts
```

Failure behavior: duplicate or blank expected tool names, invalid `minCalls`, and invalid limits throw synchronously; missing `tool` values fall back to the event `name`, and unexpected calls are reported separately instead of being treated as coverage.

## Telemetry coverage

Use `auditTelemetryCoverage` when a run has trace IDs but may be missing whole classes of instrumentation. It groups by `trace_id` or `session_id` and checks required event kinds such as `tool_call`, `latency`, `cost`, or `receipt` so replay does not mistake partial telemetry for a complete run.

```ts
import { auditTelemetryCoverage, formatTelemetryCoverage } from "./src/index.js";

const report = auditTelemetryCoverage(events, [
  "tool_call",
  "latency",
  { kind: "receipt", description: "side effects have replay artifacts" }
]);
console.log(formatTelemetryCoverage(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/telemetry-coverage.ts
```

Failure behavior: duplicate expected kinds, empty expectations, invalid `minEvents`, and invalid limits throw synchronously; missing session or trace IDs are grouped into stable `unknown-*` buckets instead of disappearing.

## Guardrail coverage

Use `auditGuardrailCoverage` when an agent emits `kind: "guardrail"` telemetry and operators need to prove expected safety checks ran, blocked calls produced block receipts, and malformed guardrail events did not masquerade as enforcement:
```ts
import { auditGuardrailCoverage, formatGuardrailCoverage } from "./src/index.js";

const report = auditGuardrailCoverage(events, {
  expected: [
    { name: "spend-cap", tool: "bankr-swap" },
    { name: "domain-allowlist", tool: "bankr-swap", require_block_receipt: true }
  ]
});
console.log(formatGuardrailCoverage(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/guardrail-coverage.ts
```

Failure behavior: invalid expected guardrail declarations and duplicate expectations throw synchronously. Missing checks, malformed timestamps/names, failed guardrails, and missing required block receipts surface as bucket statuses.

## Throughput dashboard

Use `buildThroughputDashboard` when a JSONL batch has complete event kinds but operators still need to see volume and failure-rate pressure by tool, soul, session, trace, or event name.

```ts
import { buildThroughputDashboard, formatThroughputDashboard } from "./src/index.js";

const report = buildThroughputDashboard(events, {
  dimension: "tool",
  windowMs: 60 * 60 * 1000,
  limit: 5
});
console.log(formatThroughputDashboard(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/throughput-dashboard.ts
```

Failure behavior: invalid clocks, windows, or limits throw synchronously; malformed timestamps are counted and excluded from the window so bad clocks do not fabricate throughput.

## Idle gap audit

Use `auditIdleGaps` when a trace has enough events to look alive but the useful work paused too long between receipts, tool calls, or agent steps:
```ts
import { auditIdleGaps, formatIdleGapAudit } from "./src/index.js";

const report = auditIdleGaps(events, {
  thresholdMs: 5 * 60 * 1000,
  criticalThresholdMs: 15 * 60 * 1000
});
console.log(formatIdleGapAudit(report, "today"));
```

Runnable demo:
```bash
npx tsx observability/examples/idle-gap-audit.ts
```

Failure behavior: malformed timestamps are counted and skipped, thresholds and limits fail closed synchronously, and gaps are sorted largest-first so operator attention goes to the quietest part of the run.

## Availability SLO

Use `buildAvailabilitySloReport` when operators need a service-level view instead of raw failures: success rate, error-budget remaining, and optional latency-SLO violations grouped by tool, soul, session, trace, or event name.

```ts
import { buildAvailabilitySloReport, formatAvailabilitySloReport } from "./src/index.js";

const report = buildAvailabilitySloReport(events, {
  dimension: "tool",
  targetSuccessRate: 0.99,
  latencySloMs: 500,
  limit: 5
});
console.log(formatAvailabilitySloReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/availability-slo.ts
```

Failure behavior: invalid clocks, windows, success targets, latency SLOs, or limits throw synchronously; malformed timestamps are excluded from the window, and malformed latency values are counted without dropping the event from availability math.

## Cost per success

Use `buildCostPerSuccessReport` when spend exists but raw cost totals do not say whether the agent produced successful tool calls, generations, receipts, or handoffs:

```ts
import { buildCostPerSuccessReport, formatCostPerSuccessReport } from "./src/index.js";

const report = buildCostPerSuccessReport(events, { dimension: "tool", limit: 5 });
console.log(formatCostPerSuccessReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/cost-per-success.ts
```

Failure behavior: invalid limits throw synchronously; malformed or negative USD/USDC fields are counted and treated as zero so a bad receipt cannot fabricate spend efficiency. Buckets with paid telemetry and zero successful outcomes are flagged as `ZERO_SUCCESS_SPEND`.

## Model usage report

Use `buildModelUsageReport` when cost telemetry exists but operators need the token mix behind the bill: prompt, completion, reasoning, and cached-input tokens grouped by model, upstream, session, trace, or soul version.

```ts
import { buildModelUsageReport, formatModelUsageReport } from "./src/index.js";

const report = buildModelUsageReport(events, {
  dimension: "model",
  limit: 5
});
console.log(formatModelUsageReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/model-usage.ts
```

Failure behavior: invalid limits throw synchronously; malformed token fields are counted but treated as zero so opaque or bad provider telemetry cannot fabricate usage. Missing model names land in `unknown-model`.

## Model cache efficiency report

Use `buildModelCacheEfficiencyReport` when a model-usage report shows cached input tokens but operators need to rank where prompt-cache misses are burning context or money. The reducer groups by model, upstream, session, trace, or soul version and sorts the highest uncached prompt pressure first.

```ts
import { buildModelCacheEfficiencyReport, formatModelCacheEfficiencyReport } from "./src/index.js";

const report = buildModelCacheEfficiencyReport(events, {
  dimension: "model",
  limit: 5
});
console.log(formatModelCacheEfficiencyReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/model-cache-efficiency.ts
```

Failure behavior: invalid limits throw synchronously; malformed prompt/cache token fields are counted but treated as zero, over-cached provider telemetry is counted separately, and missing model/provider/session identifiers land in stable `unknown-*` buckets.

## Token pressure report

Use `buildTokenPressureReport` when model telemetry includes context windows and operators need to catch prompts that are close to overflow before a provider rejects the next turn. The reducer groups by model, upstream, session, trace, or soul version and ranks buckets by highest prompt + reserved-output pressure.

```ts
import { buildTokenPressureReport, formatTokenPressureReport } from "./src/index.js";

const report = buildTokenPressureReport(events, {
  dimension: "model",
  warnAtRatio: 0.85,
  defaultContextWindowTokens: 128_000
});
console.log(formatTokenPressureReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/token-pressure.ts
```

Failure behavior: invalid limits, warning ratios, or default context windows throw synchronously; malformed token/window fields are counted but treated as zero, and missing model/provider/session identifiers land in stable `unknown-*` buckets.

## Output efficiency report

Use `buildOutputEfficiencyReport` when the model-usage report says tokens were spent but operators need to know which model, provider, session, trace, or soul is returning the least output for the bill. The reducer counts completion + reasoning tokens, ranks zero-output paid calls first, then highest cost per 1k output tokens.

```ts
import { buildOutputEfficiencyReport, formatOutputEfficiencyReport } from "./src/index.js";

const report = buildOutputEfficiencyReport(events, {
  dimension: "model",
  limit: 5
});
console.log(formatOutputEfficiencyReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/output-efficiency.ts
```

Failure behavior: invalid limits or minimum-cost floors throw synchronously; malformed completion/reasoning token fields are counted but treated as zero, negative costs are ignored, and missing model/provider/session identifiers land in stable `unknown-*` buckets.

## Trace timeline

Use `buildTraceTimeline` when a JSONL file answers "what happened" but not "in what order". It sorts events per trace, computes inter-event gaps, accumulates duration/cost/failure totals, and warns when a child turn points at a missing parent turn.

```ts
import { buildTraceTimeline, formatTraceTimeline } from "./src/index.js";

const report = buildTraceTimeline(events, { traceId: "trace-a" });
console.log(formatTraceTimeline(report, "trace-a"));
```

Runnable demo:

```bash
npx tsx observability/examples/trace-timeline.ts
```

Failure behavior: invalid limits throw synchronously; malformed timestamps are sorted after valid timestamps and omitted from gap calculation so one bad clock does not hide the rest of the run.

## Trace sequence diagrams

Use `buildTraceSequenceReport` when a text timeline is too dense and an operator needs a copyable Mermaid sequence diagram for a trace handoff, incident note, or README receipt. Events are sorted deterministically, tools/upstreams become participants, failed events render with failure arrows, and limit omissions remain explicit.

```ts
import { buildTraceSequenceReport, formatTraceSequences } from "./src/index.js";

const report = buildTraceSequenceReport(events, { traceId: "trace-a", title: "payment dry-run" });
console.log(formatTraceSequences(report));
```

Runnable demo:

```bash
npx tsx observability/examples/trace-sequence.ts
```

Failure behavior: invalid limits throw synchronously; malformed timestamps are counted and sorted after valid events instead of inventing an order.

## Critical path

Use `buildCriticalPathReport` when a trace has nested span telemetry and an operator needs the slowest parent→child execution chain instead of a flat latency table. The reducer ignores malformed spans without hiding the usable path, counts orphan parent links, and ranks traces by critical-path duration.

```ts
import { buildCriticalPathReport, formatCriticalPathReport } from "./src/index.js";

const report = buildCriticalPathReport(events, { traceId: "trace-a", limit: 3 });
console.log(formatCriticalPathReport(report, "incident handoff"));
```

Runnable demo:

```bash
npx tsx observability/examples/critical-path.ts
```

Failure behavior: invalid limits throw synchronously; events without usable `span_id` or `duration_ms` are counted as malformed, and missing parents are counted as orphans while still being considered as candidate roots.

## Trace integrity

Use `auditTraceIntegrity` before replaying or summarizing a JSONL batch when trace structure itself is suspect. It checks for missing trace IDs, optionally required session/turn IDs, malformed timestamps, orphan `parent_turn_id` references, receipt events that do not echo trace linkage, missing receipt IDs, and duplicate receipt IDs that could replay the same side effect twice.

```ts
import { auditTraceIntegrity, formatTraceIntegrity } from "./src/index.js";

const report = auditTraceIntegrity(events, {
  requireSessionId: true,
  requireTurnId: true,
  requireReceiptTraceLink: true,
  requireReceiptIds: true,
  requireUniqueReceiptIds: true
});
console.log(formatTraceIntegrity(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/trace-integrity.ts
```

Failure behavior: invalid limits throw synchronously; structural defects are returned as typed `error` or `warning` issues so operators can fail replay on errors while still seeing non-blocking bucketing gaps. Receipt ID checks are opt-in so legacy telemetry can still be audited, but paid or irreversible flows should enable them before replay.

## Retry storm detection

Use `detectRetryStorms` when raw error counts hide a runaway loop. It groups tool/error attempts by event name, tool, trace, or session, then flags buckets that exceed attempt/failure thresholds inside an optional time window.

```ts
import { detectRetryStorms, formatRetryStorms } from "./src/index.js";

const report = detectRetryStorms(events, {
  dimension: "tool",
  minAttempts: 3,
  minFailures: 3,
  windowMs: 5_000
});
console.log(formatRetryStorms(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/retry-storm.ts
```

Failure behavior: invalid thresholds throw synchronously; malformed timestamps are ignored for windowed density rather than guessed, and missing tool/session/trace values land in stable `unknown-*` buckets so retry loops cannot disappear.

## Heartbeat audit

Use `auditHeartbeats` when silence itself is the incident: scheduled crons, receipt writers, eval passes, or webhook drains that should emit at least one event inside a known freshness window.

```ts
import { auditHeartbeats, formatHeartbeats } from "./src/index.js";

const report = auditHeartbeats(events, {
  now: new Date(),
  expectations: [
    { key: "cron.fire", maxAgeMs: 10 * 60 * 1000 },
    { key: "receipt.write", maxAgeMs: 5 * 60 * 1000 }
  ]
});
console.log(formatHeartbeats(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/heartbeat.ts
```

Failure behavior: invalid clocks, duplicate expectations, empty keys, invalid limits, or non-positive freshness windows throw synchronously; malformed event timestamps are counted separately and do not manufacture freshness.

## Span hierarchy

Events should nest under a common `trace_id` using `parent_span_id` for multi-step runs:

```
trace (Runner.run)
  └── agent_span (each agent that runs)
        ├── generation_span (each LLM call)
        └── tool_span (each tool invocation)
              └── handoff_span | guardrail_span (when applicable)
```

Use these controlled values for `kind`: `trace`, `agent`, `generation`, `tool`, `handoff`, `guardrail`. This vocabulary makes JSONL output compatible with standard trace viewers without requiring a managed backend.

## Adding a sink

The `JsonlObservabilitySink` is the default. To ship events elsewhere (Langfuse, Datadog, a webhook), implement the `SinkProcessor` interface:

```ts
interface SinkProcessor {
  onEvent(event: ObsEvent): void | Promise<void>;
  flush(): Promise<void>;
}
```

Pass your processor at construction time or replace the default:

```ts
const sink = new JsonlObservabilitySink({ processors: [new MyDatadogProcessor()] });
```

Events still write to JSONL; processors receive a copy. To disable JSONL and use only your processor, set `{ jsonl: false }`.

## Model I/O ratio

Use `buildModelIORatioReport` when token mix and output efficiency are not enough and operators need to spot prompt-heavy calls, low output-to-input ratios, or paid calls that consumed input but produced no output:

```ts
import { buildModelIORatioReport, formatModelIORatioReport } from "./src/index.js";

const report = buildModelIORatioReport(events, {
  dimension: "model",
  lowOutputToInputRatio: 0.05
});
console.log(formatModelIORatioReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/model-io-ratio.ts
```

Failure behavior: invalid limits, ratio thresholds, or minimum-cost filters throw synchronously; malformed token fields count as malformed and zero, over-cached events clamp uncached input to zero, and negative costs do not create false paid-input-only calls.

## Model stop reasons

Use `buildModelStopReasonReport` when operators need to know whether model calls stopped normally, were truncated by output limits, ended in content filters, delegated to tools, or emitted malformed/unknown stop telemetry:

```ts
import { buildModelStopReasonReport, formatModelStopReasonReport } from "./src/index.js";

const report = buildModelStopReasonReport(events, {
  dimension: "model"
});
console.log(formatModelStopReasonReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/model-stop-reasons.ts
```

Failure behavior: invalid limits throw synchronously; malformed stop/token fields are counted but treated as unknown/zero, and `completion_tokens >= max_output_tokens` is flagged as truncation risk even if the provider reports a generic stop.

## Model fallbacks

Use `buildModelFallbackReport` when operators need to see how often a router leaves a primary model for a backup model, whether those fallbacks succeeded, what they cost, and which fallback reasons dominate. Reports include aggregate and per-bucket `success_rate`, `failure_rate`, and `avg_cost_usd` so a backup route can be judged by recovery quality, not just volume. Group by `from_model`, `to_model`, `route` (`source->target`), `upstream`, `session_id`, `trace_id`, or `soul_version`:

```ts
import { buildModelFallbackReport, formatModelFallbackReport } from "./src/index.js";

const report = buildModelFallbackReport(events, {
  dimension: "from_model"
});
console.log(formatModelFallbackReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/model-fallbacks.ts
```

Failure behavior: invalid limits throw synchronously; malformed fallback fields are counted without dropping the event, negative costs are treated as zero, and ordinary model calls without fallback attributes are ignored.

## Model policy audit

Use `auditModelPolicy` when a router, gateway, or cron should stay inside an explicit model/upstream contract. The audit treats model telemetry as replay evidence: it flags denied models, calls outside an allowlist, missing model names, unapproved upstream providers, malformed fields, and preserves cost by bucket.

```ts
import { auditModelPolicy, formatModelPolicyReport } from "./src/index.js";

const report = auditModelPolicy(events, {
  dimension: "session_id",
  allowedModels: ["gpt-5-mini"],
  deniedModels: ["legacy-model"],
  requiredUpstreams: ["gateway-primary"]
});
console.log(formatModelPolicyReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/model-policy.ts
```

Failure behavior: invalid limits and duplicate normalized policy values throw synchronously; malformed model/provider fields count as violations without inventing model names, ordinary non-model telemetry is ignored, and missing model/upstream values land in stable `unknown-*` buckets.

## Model routing budget

Use `auditModelRoutingBudget` when multi-agent systems assign cheap models to search/filter workers and stronger models to orchestrators, and operators need a replayable check that subagent model allocation stayed inside that plan. The audit reads `agent_role` / `subagent_role`, `agent_name` / `subagent_name`, `model` / `selected_model`, and `cost_usd` telemetry, then flags disallowed models, missing/unknown roles, and per-call cost overruns.

```ts
import { auditModelRoutingBudget, formatModelRoutingBudget } from "./src/index.js";

const report = auditModelRoutingBudget(events, {
  roleBudgets: [
    { role: "search", allowedModels: ["gpt-5-mini"], maxCostUsd: 0.05 },
    { role: "orchestrator", allowedModels: ["gpt-5.5"], maxCostUsd: 0.5 }
  ]
});
console.log(formatModelRoutingBudget(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/model-routing-budget.ts
```

Failure behavior: invalid limits, duplicate roles/models, empty role labels, and negative role budgets throw synchronously; malformed fields are counted without inventing values, and ordinary non-model telemetry is ignored.

## Handoff quality

Use `buildHandoffQualityReport` when routers or orchestrators emit `kind: "handoff"` telemetry and operators need to know whether specialist delegation produced receipts, carried minimal briefings, and succeeded by route:

```ts
import { buildHandoffQualityReport, formatHandoffQualityReport } from "./src/index.js";

const report = buildHandoffQualityReport(events, {
  dimension: "route"
});
console.log(formatHandoffQualityReport(report, "today"));
```

Runnable demo:

```bash
npx tsx observability/examples/handoff-quality.ts
```

Failure behavior: invalid limits throw synchronously; non-handoff telemetry is ignored, missing target/briefing/receipt fields are counted as quality gaps, and malformed attributes are counted without fabricating route metadata.

## Report CLI

Read and summarize any JSONL file:

```bash
# Today's default file (~/.soulforge/obs/YYYY-MM-DD.jsonl)
npx tsx observability/cli.ts

# A specific date
npx tsx observability/cli.ts --date 2026-06-04

# An explicit path
npx tsx observability/cli.ts --path /tmp/run.jsonl

# Machine-readable JSON
npx tsx observability/cli.ts --json
```

Or import `buildReport` / `formatReport` directly:

```ts
import { buildReport, formatReport } from "./src/report.js";
import { readJsonlEvents, JsonlObservabilitySink } from "./src/index.js";

const sink = new JsonlObservabilitySink();
const events = sink.read(); // today's events
const report = buildReport(events);
console.log(formatReport(report, "today"));
```

## Trace viewer CLI

Render events as a hierarchical tree grouped by `trace_id` → `session_id` → `turn_id`:

```bash
# Today's default file
npx tsx observability/trace-viewer.ts
# or
npm run obs:traces

# A specific date
npx tsx observability/trace-viewer.ts --date 2026-06-23

# An explicit file
npx tsx observability/trace-viewer.ts --path /tmp/run.jsonl

# Filter to a single trace
npx tsx observability/trace-viewer.ts --trace abc123

# Machine-readable JSON
npx tsx observability/trace-viewer.ts --json
```

The tree view shows ok/fail badges, per-turn total duration, accumulated cost, and inline tool calls at each event line. Child turns are nested under their parent via `parent_turn_id`.

## Verify

```bash
npm run test -- observability
npm run typecheck
npm run lint
```
