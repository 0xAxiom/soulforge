/**
 * tools/tool-planner — types
 */

/** One step in a plan: a tool call mapped to a goal and fallback. */
export interface PlanStep {
  readonly tool: string;
  readonly goal: string;
  readonly fallback: string;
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
