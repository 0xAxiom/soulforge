export type EndpointWorkflowShape = "sequential" | "parallel" | "loop";

export type EndpointWorkflowRiskCode =
  | "missing_idempotency_key"
  | "missing_retry_budget"
  | "missing_step_outputs"
  | "parallel_state_dependency"
  | "missing_join_strategy"
  | "missing_stop_condition"
  | "missing_polling_interval";

export interface EndpointWorkflowStep {
  id: string;
  tool?: string;
  reads?: string[];
  writes?: string[];
  timeoutMs?: number;
}

export interface EndpointWorkflowPlanInput {
  shape: EndpointWorkflowShape;
  steps: EndpointWorkflowStep[];
  idempotencyKey?: string;
  retryBudget?: number;
  joinStrategy?: "all" | "first_success" | "quorum";
  loopStop?: string[];
  pollingIntervalMs?: number;
}

export interface EndpointWorkflowRisk {
  code: EndpointWorkflowRiskCode;
  message: string;
  stepId?: string;
}

export interface EndpointWorkflowPlan {
  shape: EndpointWorkflowShape;
  executionModel: string;
  endpointPattern: string;
  steps: EndpointWorkflowStep[];
  guardrails: string[];
  risks: EndpointWorkflowRisk[];
  ok: boolean;
}

export function planEndpointWorkflow(input: EndpointWorkflowPlanInput): EndpointWorkflowPlan {
  const steps = [...input.steps];
  const risks: EndpointWorkflowRisk[] = [];

  if (steps.length === 0) {
    risks.push({ code: "missing_step_outputs", message: "Declare at least one endpoint workflow step." });
  }

  if (!input.idempotencyKey) {
    risks.push({ code: "missing_idempotency_key", message: "Side-effecting endpoint workflows need an idempotency key before execution." });
  }

  if (input.retryBudget === undefined || input.retryBudget < 0) {
    risks.push({ code: "missing_retry_budget", message: "Declare a non-negative retry budget so failures do not become open loops." });
  }

  for (const step of steps) {
    if (!step.writes || step.writes.length === 0) {
      risks.push({ code: "missing_step_outputs", stepId: step.id, message: `Step ${step.id} should write a named handoff/state key.` });
    }
  }

  const guardrails = ["validate endpoint input before step execution", "emit a receipt per step", "persist replay metadata"];
  let executionModel: string;
  let endpointPattern: string;

  switch (input.shape) {
    case "sequential":
      executionModel = "Run steps in declared order; each step may read prior named outputs.";
      endpointPattern = "Single request handler with chained tool calls and checkpoint after every step.";
      guardrails.push("validate reads against previous step writes");
      risks.push(...validateSequentialDependencies(steps));
      break;
    case "parallel":
      executionModel = "Run independent steps concurrently, then combine results through an explicit join.";
      endpointPattern = "Single request handler with Promise.all/worker fan-out and deterministic join receipt.";
      guardrails.push("reject sibling reads from keys written by another sibling", "declare join strategy before dispatch");
      if (!input.joinStrategy) {
        risks.push({ code: "missing_join_strategy", message: "Parallel workflows need an explicit join strategy." });
      }
      risks.push(...validateParallelIndependence(steps));
      break;
    case "loop":
      executionModel = "Run a bounded repeat/poll cycle until a named stop condition fires.";
      endpointPattern = "Polling or resume handler with retry budget, checkpointed attempts, and explicit stop predicates.";
      guardrails.push("check loop_stop after every iteration", "persist attempt count before retrying");
      if (!input.loopStop || input.loopStop.length === 0) {
        risks.push({ code: "missing_stop_condition", message: "Loop workflows need at least one explicit stop condition." });
      }
      if (input.pollingIntervalMs === undefined || input.pollingIntervalMs <= 0) {
        risks.push({ code: "missing_polling_interval", message: "Loop workflows need a positive polling interval to avoid hot spins." });
      }
      break;
  }

  return { shape: input.shape, executionModel, endpointPattern, steps, guardrails, risks, ok: risks.length === 0 };
}

export function formatEndpointWorkflowPlan(plan: EndpointWorkflowPlan): string {
  const lines = [
    `endpoint workflow: ${plan.shape}`,
    `model: ${plan.executionModel}`,
    `pattern: ${plan.endpointPattern}`,
    `steps: ${plan.steps.map((step) => step.id).join(" -> ") || "none"}`,
    `guardrails: ${plan.guardrails.join("; ")}`,
    `status: ${plan.ok ? "ok" : "blocked"}`
  ];

  if (plan.risks.length > 0) {
    lines.push("risks:");
    for (const risk of plan.risks) {
      lines.push(`- ${risk.code}${risk.stepId ? `/${risk.stepId}` : ""}: ${risk.message}`);
    }
  }

  return lines.join("\n");
}

function validateSequentialDependencies(steps: EndpointWorkflowStep[]): EndpointWorkflowRisk[] {
  const available = new Set<string>();
  const risks: EndpointWorkflowRisk[] = [];

  for (const step of steps) {
    for (const key of step.reads ?? []) {
      if (!available.has(key)) {
        risks.push({
          code: "missing_step_outputs",
          stepId: step.id,
          message: `Step ${step.id} reads ${key}, but no previous step writes it.`
        });
      }
    }
    for (const key of step.writes ?? []) available.add(key);
  }

  return risks;
}

function validateParallelIndependence(steps: EndpointWorkflowStep[]): EndpointWorkflowRisk[] {
  const siblingWrites = new Map<string, string>();
  const risks: EndpointWorkflowRisk[] = [];

  for (const step of steps) {
    for (const key of step.writes ?? []) siblingWrites.set(key, step.id);
  }

  for (const step of steps) {
    for (const key of step.reads ?? []) {
      const writer = siblingWrites.get(key);
      if (writer && writer !== step.id) {
        risks.push({
          code: "parallel_state_dependency",
          stepId: step.id,
          message: `Parallel step ${step.id} reads ${key}, which sibling ${writer} writes; make the workflow sequential or pass the value as input before dispatch.`
        });
      }
    }
  }

  return risks;
}
