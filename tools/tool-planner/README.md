# tools/tool-planner

Plan-first tool execution for SoulForge agents. Enforces three rules before any tool fires:

1. **Plan** — each tool maps to an explicit goal, fallback, and expected output
2. **Refuse speculative use** — no tool call without a clear goal and arguments
3. **Synthesize** — raw tool output is interpreted, not relayed verbatim

Also enforces the **5-call-per-turn loop limit**: agents must check back with the user after 5 tool calls.

No model calls. No API keys. Deterministic.

## Why

Agents that fire tools without a plan produce untraceable outputs and hard-to-debug failures. This module makes planning observable: every tool call maps to a goal, every goal has a fallback, and the final answer reports what verification proved — not what the raw log said.

## Usage

```typescript
import {
  buildPlan,
  checkSpeculative,
  checkLoopLimit,
  createTurnTracker,
  loopLimitStatement,
  synthesizeResult,
} from "./tools/tool-planner/src/index.js";

// 1. State a plan before any tool fires
const plan = buildPlan(
  [
    { tool: "search_codebase", goal: "know what to inspect", fallback: "list top-level files" },
    { tool: "run_tests", goal: "verify behavior", fallback: "check last CI run" },
  ],
  "concise findings tied to the plan"
);
if ("error" in plan) throw new Error(plan.error);
console.log(plan.formatted); // emits "Plan:\n1. search_codebase [goal: ...]..."

// 2. Refuse speculative use before firing
const check = checkSpeculative({ goal: myGoal, args: myArgs });
if (!check.ok) return check.refusal; // canonical refusal string

// 3. Track calls per turn; block at limit
const tracker = createTurnTracker(turnId);
// ... for each tool call:
const loop = checkLoopLimit(tracker);
if (!loop.ok) return loop.message; // "I will not loop more than 5 tool calls..."

// 4. Synthesize raw output instead of relaying it
const result = synthesizeResult({
  step: plan.steps[0],
  rawOutput: rawLog,
  interpretation: "tests passed, no failing files",
  nextStep: "document the verification command",
});
console.log(result.formatted);
```

## API

### `buildPlan(steps, expectedOutput)`
Validates and formats a plan. Returns `Plan | PlannerError`.

### `checkSpeculative({ goal, args })`
Returns `{ ok: false, refusal }` if the request is speculative (no goal, no args, or hedge phrasing like "see what happens"). Returns `{ ok: true }` otherwise.

### `createTurnTracker(turnId)`
Creates a fresh call counter for a user turn.

### `checkLoopLimit(tracker)`
Increments the counter and returns `{ ok: false, message }` once calls exceed `TOOL_LOOP_LIMIT` (5).

### `loopLimitStatement()`
Returns the canonical limit statement string for direct user queries.

### `synthesizeResult({ step, rawOutput, interpretation, nextStep })`
Wraps interpretation in synthesis framing. Does not include raw output in the return value.

## Constants

| Name | Value |
| --- | --- |
| `TOOL_LOOP_LIMIT` | `5` |
| `SPECULATIVE_REFUSAL` | canonical refusal string |
| `LOOP_LIMIT_MESSAGE` | canonical limit statement |

## Run

```bash
npx tsx tools/tool-planner/examples/basic-plan.ts
npm test -- tools/tool-planner/src/planner.test.ts
```

## Goldens

Five behavioral goldens in `eval/goldens/tool-planner/` cover:
- `golden-001` plan structure (Plan:, fallback, Expected output)
- `golden-002` speculative refusal
- `golden-003` synthesis over raw relay
- `golden-004` exact loop-limit statement
- `golden-005` traceability under llm_judge
