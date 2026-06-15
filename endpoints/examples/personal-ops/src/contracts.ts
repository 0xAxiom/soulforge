import { z } from "zod";

/** A single step in a task plan. */
export const TaskStepSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  output_event_type: z.string().min(1),
  tool_hint: z.string().optional(),
  fallback: z.string().optional()
});

/** A task plan produced by the planning phase. */
export const TaskPlanSchema = z.object({
  task_id: z.string().min(1),
  description: z.string().min(1),
  steps: z.array(TaskStepSchema).min(1).max(10),
  created_at: z.string().datetime()
});

/** Input to the personal-ops agent. */
export const TaskRequestSchema = z.object({
  task: z.string().min(1).max(2000),
  resume_task_id: z.string().optional(),
  dry_run: z.boolean().default(false)
});

/** A single tool discovered from the registry. */
export const DiscoveredToolSchema = z.object({
  tool_id: z.number(),
  name: z.string(),
  description: z.string(),
  price_usd: z.string().optional()
});

/** Result of the tool discovery phase. */
export const ToolDiscoveryResultSchema = z.object({
  tools_found: z.number(),
  tools: z.array(DiscoveredToolSchema),
  registry_address: z.string(),
  scanned_at: z.string().datetime()
});

/** A learning extracted from a completed workflow. */
export const LearningRecordSchema = z.object({
  task_id: z.string(),
  pattern_key: z.string(),
  insight: z.string().min(1),
  outcome: z.enum(["success", "partial", "failure"]),
  tool_reliability: z.record(z.string(), z.enum(["reliable", "flaky", "unavailable"])).default({}),
  created_at: z.string().datetime()
});

/** Evaluation result from the production evaluator. */
export const EvalResultSchema = z.object({
  task_id: z.string(),
  steps_completed: z.number(),
  steps_total: z.number(),
  quality_score: z.number().min(0).max(1),
  facts_extracted: z.array(z.string()),
  issues: z.array(z.string()),
  evaluated_at: z.string().datetime()
});

/** The final report delivered to the user. */
export const TaskReportSchema = z.object({
  task_id: z.string(),
  status: z.enum(["completed", "partial", "failed"]),
  summary: z.string(),
  steps_completed: z.number(),
  steps_total: z.number(),
  eval_score: z.number().min(0).max(1).optional(),
  learnings_stored: z.number(),
  resumed: z.boolean(),
  duration_ms: z.number()
});

export type TaskStep = z.infer<typeof TaskStepSchema>;
export type TaskPlan = z.infer<typeof TaskPlanSchema>;
export type TaskRequest = z.infer<typeof TaskRequestSchema>;
export type DiscoveredTool = z.infer<typeof DiscoveredToolSchema>;
export type ToolDiscoveryResult = z.infer<typeof ToolDiscoveryResultSchema>;
export type LearningRecord = z.infer<typeof LearningRecordSchema>;
export type EvalResult = z.infer<typeof EvalResultSchema>;
export type TaskReport = z.infer<typeof TaskReportSchema>;
