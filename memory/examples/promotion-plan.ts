import { formatMemoryPromotionPlan, planMemoryPromotion } from "../src/index.js";

const plans = [
  planMemoryPromotion({
    signal: "remember_requested",
    key: "preference:output-style",
    value: { style: "brief, receipt-backed reports" },
    tags: ["profile"],
    traceId: "trace-demo",
    sessionId: "session-demo",
    turnId: "turn-1"
  }),
  planMemoryPromotion({
    signal: "workflow_step_completed",
    workflowId: "research-to-build",
    stepId: "verify",
    stateSnapshot: { build_passed: true, files_changed: 4 },
    traceId: "trace-demo",
    sessionId: "session-demo",
    turnId: "turn-2"
  }),
  planMemoryPromotion({
    signal: "long_horizon_pause",
    sessionId: "session-demo",
    stateSnapshot: { stage: "waiting-for-next-fire", open_questions: [] },
    traceId: "trace-demo",
    turnId: "turn-3"
  })
];

for (const plan of plans) {
  console.log(formatMemoryPromotionPlan(plan));
}
