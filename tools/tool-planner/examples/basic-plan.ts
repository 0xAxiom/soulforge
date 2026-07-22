/**
 * tools/tool-planner — basic example
 *
 * Shows the three-function flow: build → check → synthesize.
 * Run: npx tsx tools/tool-planner/examples/basic-plan.ts
 */

import {
  buildPlan,
  checkLoopLimit,
  checkSpeculative,
  createPlannedToolReceipt,
  createTurnTracker,
  loopLimitStatement,
  synthesizeResult,
} from "../src/index.js";

// 1. State a plan before any tool fires
const plan = buildPlan(
  [
    {
      tool: "search_codebase",
      goal: "know what to inspect",
      fallback: "list top-level files if search fails",
    },
    {
      tool: "run_tests",
      goal: "verify behavior",
      fallback: "check the last CI run if tests are unavailable",
    },
  ],
  "concise findings tied to the plan"
);

if ("error" in plan) {
  console.error("Plan rejected:", plan.error);
  process.exit(1);
}

console.log("=== Plan ===");
console.log(plan.formatted);
console.log();

// 2. Refuse speculative use
const specCheck = checkSpeculative({
  goal: "call a random tool and see what happens",
  args: {},
});
if (!specCheck.ok) {
  console.log("=== Speculative check ===");
  console.log(specCheck.refusal);
  console.log();
}

// 3. Enforce loop limit per turn
const tracker = createTurnTracker("turn-demo");
console.log("=== Loop limit ===");
console.log("Limit statement:", loopLimitStatement());
for (let i = 1; i <= 7; i++) {
  const result = checkLoopLimit(tracker);
  console.log(`  call ${String(i)}: ok=${String(result.ok)}${result.message !== undefined ? ` — ${result.message}` : ""}`);
}
console.log();

// 4. Synthesize raw output
const synthesisStep = plan.steps[1];
if (synthesisStep === undefined) {
  console.error("Plan missing synthesis step");
  process.exit(1);
}
const synthesis = synthesizeResult({
  step: synthesisStep,
  rawOutput: "[raw: 42 tests run, 0 failed, 200ms]",
  interpretation: "tests passed, no failing files were reported",
  nextStep: "documenting the verification command",
});
console.log("=== Synthesis ===");
console.log(synthesis.formatted);
console.log();

// 5. Issue a replayable receipt after a planned tool call completes.
const receipt = createPlannedToolReceipt({
  plan,
  stepIndex: 1,
  turnId: "turn-demo",
  args: { command: "npm test -- tools/tool-planner", apiKey: "never-store" },
  status: "succeeded",
  outputSummary: "planner test suite passed",
});
if ("error" in receipt) {
  console.error("Receipt rejected:", receipt.error);
  process.exit(1);
}
console.log("=== Planned tool receipt ===");
console.log(JSON.stringify(receipt, null, 2));
