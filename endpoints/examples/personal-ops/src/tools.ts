import type { WorkflowStepDefinition, WorkflowDefinition } from "../../../../tools/workflow-runner/src/index.js";
import type { TaskPlan, TaskStep, DiscoveredTool, ToolDiscoveryResult, LearningRecord, EvalResult } from "./contracts.js";
import { OpsMemory } from "./memory.js";

/**
 * Plan a task by decomposing a natural-language description into workflow steps.
 * In a production agent this would call an LLM; here it demonstrates the contract.
 */
export function planTask(
  taskDescription: string,
  priorPatterns: readonly { id: string; text: string; score: number }[]
): TaskPlan {
  const taskId = `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const hasPattern = priorPatterns.length > 0;

  // A real implementation would use an LLM to decompose. This reference
  // implementation creates a standard 3-step plan to demonstrate the contract.
  const steps: TaskStep[] = [
    {
      name: "gather-context",
      description: hasPattern
        ? `Reuse prior pattern from ${priorPatterns[0]!.id} as starting context`
        : "Gather requirements and context for the task",
      output_event_type: "context_gathered"
    },
    {
      name: "execute-core",
      description: `Execute the main work: ${taskDescription.slice(0, 100)}`,
      output_event_type: "core_executed",
      fallback: "Report partial results and ask user for guidance"
    },
    {
      name: "verify-result",
      description: "Verify the output meets the task requirements",
      output_event_type: "result_verified"
    }
  ];

  return {
    task_id: taskId,
    description: taskDescription,
    steps,
    created_at: new Date().toISOString()
  };
}

/**
 * Convert a TaskPlan into a WorkflowDefinition that the workflow-runner can execute.
 * Each step's `run` function receives accumulated handoff data from prior steps.
 */
export function planToWorkflow(
  plan: TaskPlan,
  stepHandlers: ReadonlyMap<string, (data: Record<string, unknown>) => Promise<Record<string, unknown>>>
): WorkflowDefinition {
  const steps: WorkflowStepDefinition[] = plan.steps.map((step) => {
    const handler = stepHandlers.get(step.name);

    return {
      name: step.name,
      output_event_type: step.output_event_type,
      run: handler ?? (async (data) => {
        // Default handler: pass through with a marker
        return { [`${step.name}_completed`]: true, input_keys: Object.keys(data) };
      })
    };
  });

  return {
    pipelineId: plan.task_id,
    steps
  };
}

/**
 * Simulate tool discovery from ERC-8257 registry.
 * A production agent would use tools/registry-scanner to scan on-chain.
 */
export function discoverTools(taskDescription: string): ToolDiscoveryResult {
  // Reference implementation returns a static set demonstrating the contract.
  // Production: use RegistryScanner from tools/registry-scanner/
  const tools: DiscoveredTool[] = [
    { tool_id: 105, name: "gas-oracle", description: "Real-time Base gas estimates", price_usd: "$0.01" },
    { tool_id: 106, name: "ens-resolver", description: "Resolve ENS names to addresses" },
    { tool_id: 107, name: "tx-decoder", description: "Decode Base transaction calldata" },
    { tool_id: 108, name: "wallet-profile", description: "Wallet activity summary", price_usd: "$0.02" }
  ];

  return {
    tools_found: tools.length,
    tools,
    registry_address: "0x265BB2DBFC0A8165C9A1941Eb1372F349baD2cf1",
    scanned_at: new Date().toISOString()
  };
}

/**
 * Evaluate a completed workflow run.
 * A production agent would use tools/production-evaluator/.
 */
export function evaluateRun(
  taskId: string,
  stepsCompleted: number,
  stepsTotal: number,
  finalData: Record<string, unknown>
): EvalResult {
  const completionRatio = stepsTotal > 0 ? stepsCompleted / stepsTotal : 0;
  const hasOutput = Object.keys(finalData).length > 0;

  const facts: string[] = [];
  const issues: string[] = [];

  if (completionRatio === 1) facts.push("All steps completed successfully");
  else issues.push(`Only ${stepsCompleted}/${stepsTotal} steps completed`);

  if (hasOutput) facts.push(`Produced ${Object.keys(finalData).length} output keys`);
  else issues.push("No output data produced");

  return {
    task_id: taskId,
    steps_completed: stepsCompleted,
    steps_total: stepsTotal,
    quality_score: Math.round(completionRatio * (hasOutput ? 1 : 0.5) * 100) / 100,
    facts_extracted: facts,
    issues,
    evaluated_at: new Date().toISOString()
  };
}

/**
 * Extract a learning record from a completed run.
 */
export function extractLearning(
  taskId: string,
  taskDescription: string,
  evalResult: EvalResult,
  toolsUsed: readonly string[]
): LearningRecord {
  const outcome: LearningRecord["outcome"] =
    evalResult.quality_score >= 0.8 ? "success" :
    evalResult.quality_score >= 0.4 ? "partial" : "failure";

  const insight = evalResult.issues.length > 0
    ? `Issues: ${evalResult.issues.join("; ")}`
    : `Clean run: ${evalResult.facts_extracted.join("; ")}`;

  const toolReliability: Record<string, "reliable" | "flaky" | "unavailable"> = {};
  for (const tool of toolsUsed) {
    toolReliability[tool] = outcome === "failure" ? "flaky" : "reliable";
  }

  return {
    task_id: taskId,
    pattern_key: taskDescription.slice(0, 60).toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    insight,
    outcome,
    tool_reliability: toolReliability,
    created_at: new Date().toISOString()
  };
}
