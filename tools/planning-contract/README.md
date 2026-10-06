# tools/planning-contract

Compiles a soul's planning frontmatter into deterministic runtime directives. This turns the Hermes-style GOAP / `<scratch_pad>` idea from `research/2026-05-16-nous-hermes.md` into a copyable SoulForge primitive without making souls provider-specific or hiding orchestration in a runtime.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `compileSoulPlanningContract` | soul markdown | `PlanningContract` or structured issues | None | Deterministic for the same markdown |
| `compilePlanningContract` | parsed soul frontmatter | `PlanningContract` or structured issues | None | Deterministic for the same metadata |
| `draftScratchpadPlan` | goal, facts, subgoals, actions, fallback | `ScratchpadPlan` or structured issues | None | Deterministic for the same declared plan |

## API

```ts
import { compileSoulPlanningContract, formatPlanningContract } from "./tools/planning-contract/src/index.js";

const result = compileSoulPlanningContract(soulMarkdown);

if (result.ok && result.contract) {
  console.log(result.contract.promptBlock);
} else {
  console.error(formatPlanningContract(result));
}
```

Use `draftScratchpadPlan()` when the caller already has a concrete GOAP decomposition and needs a replayable `<scratch_pad>` artifact before dispatch:

```ts
import { draftScratchpadPlan } from "./tools/planning-contract/src/index.js";

const plan = draftScratchpadPlan({
  goal: "Verify endpoint health before answering.",
  knownFacts: ["Health claims require a command receipt."],
  subgoals: [{ id: "verify", goal: "Run the targeted test." }],
  actions: [{
    id: "a1",
    subgoalId: "verify",
    description: "Run endpoint tests.",
    toolName: "terminal",
    reason: "Execution is the receipt for the claim.",
  }],
  fallback: "Report the failing command if verification fails.",
});
```

## Planning modes

| Mode | Runtime meaning |
| --- | --- |
| `scratchpad` | Before the first tool call, write a private goal → facts → sub-steps → tool sequence → fallback plan. |
| `explicit-schema` | Before execution, declare the state/handoff record and ordered step graph. Stop on schema mismatch. |
| `interval` | Plan before the first action and every `planning_interval_steps` actions. Defaults to 3. |
| `none` | No special planning posture declared; preserve normal tool guardrails. |

The compiler fails closed for unknown modes and invalid interval values. It warns, but does not fail, when `planning_interval_steps` is set without `planning: interval`.

## Demo

```sh
npx tsx tools/planning-contract/examples/demo.ts
npx tsx tools/planning-contract/examples/scratchpad-plan.ts
```

## Tests

```sh
npm run test -- tools/planning-contract
```

## Relationship to other primitives

- **`souls/schema/soul.schema.json`** validates the frontmatter shape. This module compiles the validated shape into a prompt/runtime artifact.
- **`eval/score/planning-trace`** can later verify whether traces obey the compiled contract.
- **`tools/tool-planner`** can inject the `scratchpad` prompt block before multi-tool execution.
