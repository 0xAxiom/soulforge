import { formatEndpointWorkflowPlan, planEndpointWorkflow } from "../src/index.js";

const sequential = planEndpointWorkflow({
  shape: "sequential",
  idempotencyKey: "agent-run-001",
  retryBudget: 1,
  steps: [
    { id: "inspect-url", tool: "url.fetch", writes: ["page"] },
    { id: "extract-claims", tool: "claims.extract", reads: ["page"], writes: ["claims"] },
    { id: "score", tool: "eval.score", reads: ["claims"], writes: ["report"] }
  ]
});

const parallelWithHiddenDependency = planEndpointWorkflow({
  shape: "parallel",
  idempotencyKey: "agent-run-002",
  retryBudget: 0,
  joinStrategy: "all",
  steps: [
    { id: "researcher", tool: "web.search", writes: ["findings"] },
    { id: "writer", tool: "draft.write", reads: ["findings"], writes: ["draft"] }
  ]
});

const loop = planEndpointWorkflow({
  shape: "loop",
  idempotencyKey: "agent-run-003",
  retryBudget: 5,
  pollingIntervalMs: 2_000,
  loopStop: ["status:complete", "retry_budget_exhausted"],
  steps: [{ id: "poll-job", tool: "job.status", writes: ["status"] }]
});

console.log(formatEndpointWorkflowPlan(sequential));
console.log("\n---\n");
console.log(formatEndpointWorkflowPlan(parallelWithHiddenDependency));
console.log("\n---\n");
console.log(formatEndpointWorkflowPlan(loop));
