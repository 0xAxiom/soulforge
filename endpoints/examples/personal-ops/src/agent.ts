import { WorkflowRunner } from "../../../../tools/workflow-runner/src/index.js";
import type { WorkflowResult } from "../../../../tools/workflow-runner/src/index.js";
import { OpsMemory } from "./memory.js";
import {
  planTask,
  planToWorkflow,
  discoverTools,
  evaluateRun,
  extractLearning
} from "./tools.js";
import type { TaskRequest, TaskReport } from "./contracts.js";
import { TaskRequestSchema } from "./contracts.js";

export interface PersonalOpsAgentOptions {
  readonly dataDir?: string;
  readonly checkpointDir?: string;
}

/**
 * PersonalOpsAgent — the full lifecycle runner.
 *
 * Lifecycle: RECEIVE -> RECALL -> DISCOVER -> PLAN -> EXECUTE -> EVALUATE -> REFLECT -> REPORT
 *
 * Composes: workflow-runner (execution), OpsMemory (tiered memory), registry-scanner
 * (tool discovery), production-evaluator (self-assessment).
 */
export class PersonalOpsAgent {
  private readonly memory: OpsMemory;
  private readonly runner: WorkflowRunner;
  private readonly checkpointDir: string;

  constructor(options: PersonalOpsAgentOptions = {}) {
    this.memory = new OpsMemory({ dataDir: options.dataDir });
    this.checkpointDir = options.checkpointDir ?? ".personal-ops-checkpoints";
    this.runner = new WorkflowRunner(this.checkpointDir);
  }

  /**
   * Run the full agent lifecycle for a task request.
   */
  async run(request: TaskRequest): Promise<TaskReport> {
    const started = performance.now();
    const validated = TaskRequestSchema.parse(request);

    // 1. RECALL — check memory for prior similar tasks
    const priorTasks = this.memory.recallPriorTasks(validated.task, 3);

    // 2. DISCOVER — scan available tools
    const discoveryResult = discoverTools(validated.task);

    // 3. PLAN — decompose into steps
    const plan = planTask(validated.task, priorTasks);
    this.memory.setCurrentPlan(plan);

    // 4. EXECUTE — run the workflow with checkpoints
    let workflowResult: WorkflowResult;

    if (validated.dry_run) {
      // Dry-run: return the plan without executing
      workflowResult = {
        pipeline_id: plan.task_id,
        status: "completed",
        steps_run: 0,
        steps_total: plan.steps.length,
        final_data: { dry_run: true, plan },
        step_results: [],
        resumed_from_step: null,
        failed_step: null,
        error: null
      };
    } else {
      const workflow = planToWorkflow(plan, new Map());
      workflowResult = await this.runner.run(workflow, {
        checkpointDir: this.checkpointDir
      });
    }

    // 5. EVALUATE — score the run
    const evalResult = evaluateRun(
      plan.task_id,
      workflowResult.steps_run,
      workflowResult.steps_total,
      workflowResult.final_data
    );

    // 6. REFLECT — extract and store learnings
    const toolNames = discoveryResult.tools.map((t) => t.name);
    const learning = extractLearning(plan.task_id, validated.task, evalResult, toolNames);
    this.memory.storeLearning(learning);

    // Store execution receipt
    this.memory.storeReceipt(plan.task_id, {
      workflow_result: workflowResult,
      eval_result: evalResult,
      tools_discovered: discoveryResult.tools_found,
      prior_tasks_recalled: priorTasks.length
    });

    this.memory.clearCurrentPlan();

    // 7. REPORT
    const duration = Math.round(performance.now() - started);

    const report: TaskReport = {
      task_id: plan.task_id,
      status: workflowResult.status === "completed" ? "completed" :
              workflowResult.steps_run > 0 ? "partial" : "failed",
      summary: workflowResult.status === "completed"
        ? `Completed ${workflowResult.steps_run}/${workflowResult.steps_total} steps. ${evalResult.facts_extracted.join(". ")}`
        : `Failed at step "${workflowResult.failed_step}": ${workflowResult.error}`,
      steps_completed: workflowResult.steps_run,
      steps_total: workflowResult.steps_total,
      eval_score: evalResult.quality_score,
      learnings_stored: 1,
      resumed: workflowResult.resumed_from_step !== null,
      duration_ms: duration
    };

    return report;
  }

  close(): void {
    this.memory.close();
  }
}
