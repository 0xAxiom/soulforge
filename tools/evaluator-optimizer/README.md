# tools/evaluator-optimizer

TypeScript runtime for the evaluator-optimizer pattern: a generator + inline critic loop that retries with its own critique until the output passes or the retry budget runs out.

Implements the loop contract from `souls/examples/evaluator-optimizer-soul.md`. Informed by Vercel AI SDK v5's Evaluator-Optimizer workflow pattern (`research/2026-05-25-vercel-ai-sdk.md`).

## Why

A single generation pass has known failure modes you can name upfront. This module runs a structured loop: generate a draft, evaluate it against explicit criteria, inject the critique, retry. The audit trail (every round's draft and verdict) is the full record of what happened.

This is distinct from `eval/` (offline golden-replay testing). The evaluator-optimizer runs at task time — it is the agent's quality loop, not a development-time harness.

## No model calls. Bring your own generate and evaluate.

The caller supplies pluggable `generate` and `evaluate` functions. They can call any model, run a heuristic, or use a test double. The loop logic is model-agnostic.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `runEvaluatorOptimizer` | task, criteria, max_rounds, generate fn, evaluate fn | `EvaluatorOptimizerResult` | Whatever caller's generate/evaluate do | Deterministic given same generate/evaluate |

## API

```ts
import { runEvaluatorOptimizer, formatResult } from "./tools/evaluator-optimizer/src/index.js";

const result = await runEvaluatorOptimizer({
  task: "Write a product description for a noise-canceling headset.",
  criteria: [
    "Mentions noise cancellation explicitly",
    "Includes a benefit for remote workers",
    "Under 80 words",
  ],
  max_rounds: 3, // default; range 1–5
  generate: async ({ task, round, prior_draft, critique }) => {
    // Call your LLM here. critique is injected on retries.
    const prompt = critique
      ? `Task: ${task}\n\nPrior draft:\n${prior_draft}\n\nCritique: ${critique}\n\nRevise:`
      : `Task: ${task}\n\nWrite:`;
    const draft = await myLLM(prompt);
    return { draft };
  },
  evaluate: async ({ draft, criteria }) => {
    // Evaluate the draft. Return a structured verdict.
    const perCriterion = await Promise.all(
      criteria.map(async (criterion) => {
        const passed = await checkCriterion(draft, criterion);
        return { criterion, passed, note: passed ? "ok" : "not met" };
      })
    );
    const passed = perCriterion.every((c) => c.passed);
    return {
      passed,
      critique: passed ? "" : `Fix: ${perCriterion.filter((c) => !c.passed).map((c) => c.note).join("; ")}`,
      per_criterion: perCriterion,
    };
  },
});

console.log(formatResult(result));
// Evaluator-Optimizer: PASSED after 2 round(s)
// Round 1: fail
//   Critique: Fix: not met
//   [-] Under 80 words: not met
// Round 2: pass
//   [+] Mentions noise cancellation explicitly: ok
//   [+] Includes a benefit for remote workers: ok
//   [+] Under 80 words: ok
// Output: ...
```

## Loop exit conditions

```
1. evaluate returns passed: true   → stop, result.passed = true
2. round == max_rounds             → stop, result.passed = false (budget exhausted)
```

Both conditions are checked after every evaluation. The loop never exits on model whim.

## Result shape

```ts
interface EvaluatorOptimizerResult {
  output: string;          // accepted draft, or best-effort after budget exhaustion
  rounds: number;          // how many cycles ran
  passed: boolean;         // whether final draft passed all criteria
  critique_log: Array<{   // one entry per round
    round: number;
    draft: string;
    verdict: EvaluationVerdict;
    passed: boolean;
  }>;
}
```

## Run tests

```bash
npm test -- evaluator-optimizer
```

## Typecheck

```bash
npm run typecheck
```

## When to use

- The task has explicitly testable criteria (not subjective preference).
- A single generation pass has known, nameable failure modes.
- You want the retry logic to be auditable — every round logged, critique never silently dropped.

## When not to use

- Criteria are vague or purely subjective — the evaluator will either rubber-stamp or block arbitrarily.
- The task is cheap enough that three independent generations + picking the best is simpler.
- Schema validation is the real constraint — use `typed-output-soul` + `max_retries` instead.
