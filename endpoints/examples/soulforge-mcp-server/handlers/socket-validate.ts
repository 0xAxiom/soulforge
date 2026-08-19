import { validateSockets } from "../../../../tools/socket-validator/src/index.js";
import type { SocketIssue, StepPropertySchema, TypedStepDefinition } from "../../../../tools/socket-validator/src/index.js";

// ── socket_validate ───────────────────────────────────────────────────────────

export interface StepInputDescriptor {
  name: string;
  output_event_type: string;
  input_schema?: {
    required?: string[];
    properties?: Record<string, StepPropertySchema>;
  };
  output_schema?: {
    properties?: Record<string, StepPropertySchema>;
  };
}

export interface SocketValidateInput {
  steps: StepInputDescriptor[];
  initial_keys?: string[];
}

export interface SocketValidateOutput {
  valid: boolean;
  step_count: number;
  error_count: number;
  warning_count: number;
  final_provided_keys: string[];
  issues: Array<{
    kind: "error" | "warning";
    code: string;
    message: string;
    step_name: string;
    key?: string;
    expected_type?: string;
    actual_type?: string;
  }>;
}

/**
 * Build-time socket compatibility validation across an ordered list of typed steps.
 * Checks that each step's required inputs will be produced by a prior step.
 * Deterministic — no side effects.
 */
export function socketValidate(input: SocketValidateInput): SocketValidateOutput {
  if (!Array.isArray(input.steps)) {
    throw new Error("steps must be an array of step descriptors");
  }

  // Attach stub run functions — WorkflowStepDefinition requires run,
  // but it is never invoked during build-time validation.
  const typedSteps: TypedStepDefinition[] = input.steps.map((s) => ({
    name: s.name,
    output_event_type: s.output_event_type,
    run: async (_data: Record<string, unknown>) => ({}),
    ...(s.input_schema !== undefined && { input_schema: s.input_schema }),
    ...(s.output_schema !== undefined && { output_schema: s.output_schema }),
  }));

  const result = validateSockets(typedSteps, input.initial_keys ?? []);

  const issues = (result.issues as readonly SocketIssue[]).map((issue) => {
    const mapped: SocketValidateOutput["issues"][number] = {
      kind: issue.kind,
      code: issue.code,
      message: issue.message,
      step_name: issue.step_name,
    };
    if (issue.key !== undefined) mapped.key = issue.key;
    if (issue.expected_type !== undefined) mapped.expected_type = issue.expected_type;
    if (issue.actual_type !== undefined) mapped.actual_type = issue.actual_type;
    return mapped;
  });

  return {
    valid: result.valid,
    step_count: input.steps.length,
    error_count: result.errors.length,
    warning_count: result.warnings.length,
    final_provided_keys: Array.from(result.final_provided_keys),
    issues,
  };
}
