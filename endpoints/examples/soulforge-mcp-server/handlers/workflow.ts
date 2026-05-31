import { WorkflowValidator } from "../../../../tools/workflow-validator/src/index.js";

// ── workflow_validate ─────────────────────────────────────────────────────────

/**
 * Declarative step descriptor — no `run` function needed.
 * Callers describe the pipeline shape; WorkflowValidator checks structural
 * correctness (unique step names, safe pipelineId, unique output_event_types)
 * before any code executes.
 */
export interface StepDescriptor {
  name: string;
  output_event_type: string;
}

export interface WorkflowValidateInput {
  pipeline_id: string;
  steps: StepDescriptor[];
}

export interface WorkflowValidateIssue {
  kind: "error" | "warning";
  code: string;
  message: string;
  step_name?: string;
}

export interface WorkflowValidateOutput {
  valid: boolean;
  pipeline_id: string;
  step_count: number;
  error_count: number;
  warning_count: number;
  issues: WorkflowValidateIssue[];
}

const validator = new WorkflowValidator();

export function workflowValidate(input: WorkflowValidateInput): WorkflowValidateOutput {
  if (!Array.isArray(input.steps)) {
    throw new Error("steps must be an array of { name, output_event_type } objects");
  }

  // Attach stub run functions so WorkflowValidator can run its full check suite.
  // The stubs are never executed — this is build-time validation only.
  const definition = {
    pipelineId: input.pipeline_id,
    steps: input.steps.map((s) => ({
      name: s.name,
      output_event_type: s.output_event_type,
      run: async (_data: Record<string, unknown>) => ({}),
    })),
  };

  const result = validator.validate(definition);

  return {
    valid: result.valid,
    pipeline_id: result.pipeline_id,
    step_count: result.step_count,
    error_count: result.errors.length,
    warning_count: result.warnings.length,
    issues: result.issues.map((issue) => {
      const mapped: WorkflowValidateIssue = {
        kind: issue.kind,
        code: issue.code,
        message: issue.message,
      };
      if (issue.step_name != null) mapped.step_name = issue.step_name;
      return mapped;
    }),
  };
}
