# tools/fanout-runner

Parallel specialist dispatch for context-isolated fan-out agents. Implements the execution model for `souls/examples/context-isolated-fanout-soul.md`.

Informed by the Haystack AsyncPipeline insight (`research/2026-05-28-haystack.md`): independent branches should run concurrently by default, without explicit threading code. This module makes that the default for soulforge fan-out patterns.

## Why

`workflow-runner` is sequential: each step waits for the previous one. That is correct for pipelines where step B needs step A's output. For fan-out patterns — where all specialists receive independent briefings and produce independent results — sequential execution wastes latency for no gain.

`fanout-runner` dispatches all specialists concurrently via `Promise.allSettled`. The total wall time is bounded by the slowest specialist, not the sum.

## Design

| Invariant | How it's enforced |
| --- | --- |
| No specialist waits for another | `Promise.allSettled` dispatches all concurrently |
| Errors surface, never substitute | Errors are collected as typed `SpecialistResult` with `status: "error"` |
| abort_on_error is the default | Matches the soul's `abort_on_error: true` policy |
| Dispatch order is preserved | `dispatched` array, `succeeded`/`failed` keyed by dispatch order |
| Context hygiene enforced before dispatch | `validateContextIsolation` rejects raw transcript/history keys before any specialist runs |
| Duplicate names are rejected at validation time | `validateTasks` throws before any dispatch |

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `runFanout` | tasks array, options | `FanoutResult` | None (specialists own their side effects) | Deterministic given same specialists and briefings |
| `validateTasks` | tasks array | void or throws | None | Always deterministic |
| `validateContextIsolation` | tasks array, forbidden-key options | pass/fail report with issue paths | None | Deterministic raw-history leak audit before dispatch |
| `assertContextIsolation` | tasks array, forbidden-key options | void or throws | None | Fail-closed guard for context-isolated specialists |
| `summarizeFanout` | fan-out result | compact status/count/failure/slowest-specialist receipt | None | Deterministic |

## API

```ts
import { runFanout, validateContextIsolation, type SpecialistTask } from "./tools/fanout-runner/src/index.js";

const tasks: SpecialistTask[] = [
  {
    name: "security-reviewer",
    briefing: { repo_path: "/src", target_module: "auth", scope_note: "Focus: secrets." },
    run: async (briefing) => {
      // Call your agent here. Return a plain object.
      return { findings: ["No issues."], severity: "ok" };
    },
  },
  {
    name: "test-coverage-scanner",
    briefing: { repo_path: "/src", target_module: "auth", scope_note: "Focus: branch coverage." },
    run: async (briefing) => {
      return { findings: ["82% coverage."], severity: "warn" };
    },
  },
];

const isolation = validateContextIsolation(tasks, { require_non_empty: true });
if (!isolation.passed) throw new Error(isolation.issues.map((i) => i.message).join("\n"));

const result = await runFanout(tasks, { abort_on_error: true, enforce_context_isolation: true });

console.log(result.status);          // "completed" | "failed"
console.log(result.succeeded);       // ["security-reviewer", "test-coverage-scanner"]
console.log(result.failed);          // []
console.log(result.aborted_by);      // null
console.log(result.total_wall_time_ms);

for (const [name, r] of Object.entries(result.results)) {
  if (r.status === "ok") {
    console.log(name, r.result, r.wall_time_ms);
  } else {
    console.log(name, "ERROR", r.error, r.error_type);
  }
}
```

## Result shape

```ts
interface FanoutResult<TResult> {
  status: "completed" | "failed";
  results: Record<string, SpecialistResult<TResult>>;
  dispatched: string[];      // specialist names in dispatch order
  succeeded: string[];
  failed: string[];
  total_wall_time_ms: number;
  aborted_by: string | null; // first failing specialist if abort_on_error, else null
}
```

## Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `abort_on_error` | boolean | `true` | If true, failure status is set on first specialist error. In-flight specialists are still awaited. |
| `trace_id` | string | undefined | Optional trace ID for observability correlation. |
| `enforce_context_isolation` | boolean | `false` | When true, `runFanout` calls `assertContextIsolation(..., { require_non_empty: true })` before dispatch. |

## Context-isolation audit

`validateContextIsolation` turns the minimal-briefing rule into an executable preflight check. It recursively rejects briefing keys that usually mean raw parent context leaked into a specialist: `messages`, `conversation`, `history`, `parent_history`, `raw_history`, `transcript`, `full_transcript`, `full_context`, and `chat_log`. Callers can add project-specific forbidden keys.

```ts
const report = validateContextIsolation(tasks, {
  require_non_empty: true,
  forbidden_keys: ["secret_notes"],
});

if (!report.passed) {
  // Do not dispatch. Rewrite briefings into minimal extracted facts first.
  console.log(report.issues);
}
```

## Run the example

```bash
tsx tools/fanout-runner/examples/code-review-fanout.ts
```

Simulates a 3-specialist code review fan-out (security, test-coverage, dependency-audit) running in parallel and assembling results into a summary table.

## Run tests

```bash
npx vitest run tools/fanout-runner/src/fanout-runner.test.ts
```

22 tests covering: single specialist success, multi-specialist parallel collection, dispatch order preservation, context-isolation leak checks, error capture, abort_on_error behavior, non-Error throws, and validation invariants.

## Files

| Path | Purpose |
| --- | --- |
| `src/index.ts` | `runFanout`, `validateTasks`, all types |
| `src/fanout-runner.test.ts` | 17 unit tests |
| `examples/code-review-fanout.ts` | Runnable parallel code-review example |

## Relationship to other primitives

| Primitive | When to use |
| --- | --- |
| `workflow-runner` | Steps depend on each other's outputs (sequential pipeline) |
| `fanout-runner` | Steps are independent (parallel fan-out) |
| `workflow-validator` | Validate a WorkflowDefinition before passing to workflow-runner |
| `workflow-checkpointer` | Resume a sequential pipeline from a checkpoint |
