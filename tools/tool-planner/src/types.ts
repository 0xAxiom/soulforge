/**
 * tools/tool-planner — types
 */

/** One step in a plan: a tool call mapped to a goal and fallback. */
export interface PlanStep {
  readonly tool: string;
  readonly goal: string;
  readonly fallback: string;
}

/** Status captured after executing a planned tool step. */
export type PlannedToolReceiptStatus = "succeeded" | "failed" | "skipped";

/** Safe argument summary for an executed tool call. Raw values are never stored. */
export interface PlannedToolArgumentSummary {
  readonly keys: readonly string[];
  readonly redacted_keys: readonly string[];
}

/** Replayable receipt linking an executed tool call back to a validated plan step. */
export interface PlannedToolReceipt {
  readonly receipt_id: string;
  readonly plan_step_index: number;
  readonly turn_id: string;
  readonly tool: string;
  readonly goal: string;
  readonly fallback: string;
  readonly status: PlannedToolReceiptStatus;
  readonly args: PlannedToolArgumentSummary;
  readonly output_summary: string;
  readonly error_summary?: string;
}

/** A validated plan ready for execution. */
export interface Plan {
  readonly steps: readonly PlanStep[];
  readonly expectedOutput: string;
  readonly formatted: string;
}

/** Result of a speculative-use check. */
export interface SpeculativeCheckResult {
  readonly ok: boolean;
  readonly refusal?: string;
}

/** Result of synthesizing raw tool output. */
export interface SynthesisResult {
  readonly synthesis: string;
  readonly formatted: string;
}

/** Call-count tracker per user turn. */
export interface TurnCallTracker {
  readonly turnId: string;
  callCount: number;
}

/** Result of checking whether the loop limit is exceeded. */
export interface LoopLimitResult {
  readonly ok: boolean;
  readonly callCount: number;
  readonly limit: number;
  readonly message?: string;
}

/** Error type for all planner operations. */
export interface PlannerError {
  readonly ok: false;
  readonly error: string;
}
