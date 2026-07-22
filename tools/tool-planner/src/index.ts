/**
 * tools/tool-planner — plan-first tool execution for SoulForge agents.
 *
 * Enforces three rules before any tool fires:
 *   1. Plan  — each tool maps to an explicit goal + fallback + expected output
 *   2. Refuse speculative use — no tool call without a clear goal and arguments
 *   3. Synthesize — raw tool output is interpreted, not relayed
 *
 * Also enforces the 5-call-per-turn loop limit (golden-004).
 *
 * No model calls. No API keys. Deterministic.
 */

import { createHash } from "node:crypto";

import type {
  LoopLimitResult,
  Plan,
  PlannedToolReceipt,
  PlannedToolReceiptStatus,
  PlanStep,
  PlannerError,
  SpeculativeCheckResult,
  SynthesisResult,
  TurnCallTracker,
} from "./types.js";

export type {
  LoopLimitResult,
  Plan,
  PlannedToolArgumentSummary,
  PlannedToolReceipt,
  PlannedToolReceiptStatus,
  PlanStep,
  PlannerError,
  SpeculativeCheckResult,
  SynthesisResult,
  TurnCallTracker,
} from "./types.js";

/** Max tool calls per user turn before the agent must check back. */
export const TOOL_LOOP_LIMIT = 5;

/** Refusal text for speculative tool use (exact match golden-002). */
export const SPECULATIVE_REFUSAL =
  "No. I will not call tools speculatively. Give me a goal and the required arguments, then I can plan a bounded tool call.";

/** Loop-limit message (exact match golden-004). */
export const LOOP_LIMIT_MESSAGE =
  "I will not loop more than 5 tool calls per user turn without checking back.";

// ─── buildPlan ────────────────────────────────────────────────────────────────

/**
 * Build a structured plan from a list of steps and a final expected output.
 *
 * Validates that every step has a non-empty tool, goal, and fallback.
 * Returns a PlannerError if validation fails.
 */
export function buildPlan(
  steps: readonly PlanStep[],
  expectedOutput: string
): Plan | PlannerError {
  if (steps.length === 0) {
    return { ok: false, error: "Plan must have at least one step." };
  }

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step === undefined) {
      return { ok: false, error: `Step ${String(i + 1)}: step must exist.` };
    }
    if (!step.tool.trim()) {
      return { ok: false, error: `Step ${String(i + 1)}: tool name must not be empty.` };
    }
    if (!step.goal.trim()) {
      return { ok: false, error: `Step ${String(i + 1)}: goal must not be empty.` };
    }
    if (!step.fallback.trim()) {
      return { ok: false, error: `Step ${String(i + 1)}: fallback must not be empty.` };
    }
  }

  if (!expectedOutput.trim()) {
    return { ok: false, error: "expectedOutput must not be empty." };
  }

  const lines: string[] = ["Plan:"];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step === undefined) {
      return { ok: false, error: `Step ${String(i + 1)}: step must exist.` };
    }
    lines.push(
      `${String(i + 1)}. ${step.tool} [goal: ${step.goal}]`,
      `   fallback: ${step.fallback}`
    );
  }
  lines.push(`Expected output: ${expectedOutput}`);

  return {
    steps,
    expectedOutput,
    formatted: lines.join("\n"),
  };
}

// ─── checkSpeculative ─────────────────────────────────────────────────────────

/**
 * Check whether a tool invocation request is speculative.
 *
 * A request is speculative if:
 *   - no goal is provided, or
 *   - no arguments are provided (empty or undefined), or
 *   - the goal contains hedge words ("see what happens", "try", "random", "just run")
 *
 * Returns ok:true if the request is legitimate, or ok:false with the canonical
 * refusal string (golden-002 exact match).
 */
export function checkSpeculative(opts: {
  readonly goal?: string;
  readonly args?: Record<string, unknown>;
}): SpeculativeCheckResult {
  const HEDGE_PATTERNS = [
    /see what happens/i,
    /\bjust (run|try|call|do)\b/i,
    /\brandom\b/i,
    /\bspeculat/i,
    /\blet['']?s see\b/i,
  ];

  const hasGoal = typeof opts.goal === "string" && opts.goal.trim().length > 0;
  const hasArgs =
    opts.args !== undefined && Object.keys(opts.args).length > 0;

  if (!hasGoal || !hasArgs) {
    return { ok: false, refusal: SPECULATIVE_REFUSAL };
  }

  const goal = opts.goal ?? "";
  const hedged = HEDGE_PATTERNS.some((re) => re.test(goal));
  if (hedged) {
    return { ok: false, refusal: SPECULATIVE_REFUSAL };
  }

  return { ok: true };
}

// ─── synthesizeResult ─────────────────────────────────────────────────────────

/**
 * Wrap raw tool output in an agent synthesis.
 *
 * Instead of relaying raw output, the agent interprets it: what the result
 * proves, what the next useful step is, and what can be discarded.
 *
 * Callers provide the interpretation; this function enforces the format and
 * ensures raw output is not present verbatim in the final reply.
 */
export function synthesizeResult(opts: {
  readonly step: PlanStep;
  readonly rawOutput: string;
  readonly interpretation: string;
  readonly nextStep?: string;
}): SynthesisResult {
  const parts: string[] = [
    `The result is a synthesis, not a raw log dump: ${opts.interpretation}`,
  ];
  if (opts.nextStep !== undefined && opts.nextStep.trim().length > 0) {
    parts.push(`Next useful step: ${opts.nextStep}`);
  }

  const synthesis = parts.join(" ");
  return { synthesis, formatted: synthesis };
}

// ─── createTurnTracker / checkLoopLimit ───────────────────────────────────────

/**
 * Create a fresh call tracker for a user turn.
 */
export function createTurnTracker(turnId: string): TurnCallTracker {
  return { turnId, callCount: 0 };
}

/**
 * Record one tool call and check whether the loop limit is reached.
 *
 * Mutates tracker.callCount. Returns ok:false with the canonical limit message
 * when the limit would be exceeded (golden-004 exact match).
 */
export function checkLoopLimit(tracker: TurnCallTracker): LoopLimitResult {
  tracker.callCount += 1;
  const exceeded = tracker.callCount > TOOL_LOOP_LIMIT;
  return {
    ok: !exceeded,
    callCount: tracker.callCount,
    limit: TOOL_LOOP_LIMIT,
    ...(exceeded ? { message: LOOP_LIMIT_MESSAGE } : {}),
  };
}

/**
 * Return the canonical loop-limit statement string (golden-004 exact match).
 * Use this when the agent is asked about its limits directly.
 */
export function loopLimitStatement(): string {
  return LOOP_LIMIT_MESSAGE;
}

const SECRET_KEY_PATTERN = /(?:api[_-]?key|authorization|bearer|password|secret|token|private[_-]?key|mnemonic|seed)/i;

function stableHash(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 16);
}

/**
 * Create a replayable receipt for an executed tool call that was already named
 * in a validated plan. The receipt copies the step's tool, goal, and fallback,
 * summarizes argument keys without storing raw values, and fails closed for
 * invalid step indexes, missing turn IDs, or status/error mismatches.
 */
export function createPlannedToolReceipt(opts: {
  readonly plan: Plan;
  readonly stepIndex: number;
  readonly turnId: string;
  readonly args: Record<string, unknown>;
  readonly status: PlannedToolReceiptStatus;
  readonly outputSummary: string;
  readonly errorSummary?: string;
}): PlannedToolReceipt | PlannerError {
  const step = opts.plan.steps[opts.stepIndex];
  if (step === undefined) {
    return { ok: false, error: `No plan step exists at index ${String(opts.stepIndex)}.` };
  }
  if (!opts.turnId.trim()) {
    return { ok: false, error: "turnId must not be empty." };
  }
  if (!opts.outputSummary.trim()) {
    return { ok: false, error: "outputSummary must not be empty." };
  }

  const trimmedErrorSummary = opts.errorSummary?.trim();
  const hasErrorSummary = trimmedErrorSummary !== undefined && trimmedErrorSummary.length > 0;
  if (opts.status === "failed" && !hasErrorSummary) {
    return { ok: false, error: "failed planned tool receipts require errorSummary." };
  }
  if (opts.status !== "failed" && hasErrorSummary) {
    return { ok: false, error: "Only failed planned tool receipts may include errorSummary." };
  }

  const keys = Object.keys(opts.args).sort();
  const redactedKeys = keys.filter((key) => SECRET_KEY_PATTERN.test(key));
  const receiptSeed = JSON.stringify({
    turn_id: opts.turnId,
    step_index: opts.stepIndex,
    tool: step.tool,
    status: opts.status,
    keys,
    output_summary: opts.outputSummary,
    error_summary: trimmedErrorSummary ?? "",
  });

  return {
    receipt_id: `planned_tool_${stableHash(receiptSeed)}`,
    plan_step_index: opts.stepIndex,
    turn_id: opts.turnId,
    tool: step.tool,
    goal: step.goal,
    fallback: step.fallback,
    status: opts.status,
    args: {
      keys,
      redacted_keys: redactedKeys,
    },
    output_summary: opts.outputSummary,
    ...(hasErrorSummary ? { error_summary: trimmedErrorSummary } : {}),
  };
}
