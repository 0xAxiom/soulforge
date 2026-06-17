/**
 * tools/evaluator-optimizer — generator + inline critic loop.
 *
 * Implements the runtime contract for souls/examples/evaluator-optimizer-soul.md.
 * Informed by Vercel AI SDK v5's Evaluator-Optimizer workflow pattern
 * (research/2026-05-25-vercel-ai-sdk.md).
 *
 * The caller supplies pluggable generate and evaluate functions so the loop
 * works with any model, heuristic, or test double. No model calls inside.
 */

// ─── Types ───────────────────────────────────────────────────────────────────

/** Per-criterion result from one evaluation pass. */
export interface CriterionResult {
  readonly criterion: string;
  readonly passed: boolean;
  readonly note: string;
}

/** Structured verdict returned by the caller-supplied evaluator. */
export interface EvaluationVerdict {
  /** True only when every criterion passes. */
  readonly passed: boolean;
  /** Single actionable critique for the generator. Empty string if passed. */
  readonly critique: string;
  /** Per-criterion breakdown. */
  readonly per_criterion: readonly CriterionResult[];
}

/** One entry in the critique log — one per generator→evaluator cycle. */
export interface CritiqueLogEntry {
  readonly round: number;
  readonly draft: string;
  readonly verdict: EvaluationVerdict;
  readonly passed: boolean;
}

/** Final result returned by runEvaluatorOptimizer. */
export interface EvaluatorOptimizerResult {
  /** Accepted draft, or best-effort draft after budget exhaustion. */
  readonly output: string;
  /** How many generator→evaluator cycles ran (1-indexed). */
  readonly rounds: number;
  /** Whether the final draft passed all criteria. */
  readonly passed: boolean;
  /** Full audit trail: one entry per round. */
  readonly critique_log: readonly CritiqueLogEntry[];
}

/** Input to the caller-supplied generate function. */
export interface GenerateDraftInput {
  readonly task: string;
  readonly round: number;
  readonly prior_draft?: string;
  readonly critique?: string;
}

/** Output from the caller-supplied generate function. */
export interface GenerateDraftOutput {
  readonly draft: string;
}

/** Input to the caller-supplied evaluate function. */
export interface EvaluateDraftInput {
  readonly draft: string;
  readonly criteria: readonly string[];
}

/** Options for runEvaluatorOptimizer. */
export interface EvaluatorOptimizerOptions {
  /** The generation task. */
  readonly task: string;
  /** Quality criteria the draft must meet. Between 1 and 10 items. */
  readonly criteria: readonly string[];
  /** Maximum generator→evaluator cycles. Between 1 and 5. Defaults to 3. */
  readonly max_rounds?: number;
  /**
   * Generates a draft given the task and optional prior-round context.
   * May be async or sync.
   */
  readonly generate: (input: GenerateDraftInput) => Promise<GenerateDraftOutput> | GenerateDraftOutput;
  /**
   * Evaluates a draft against the criteria list. Returns a structured verdict.
   * May be async or sync.
   */
  readonly evaluate: (input: EvaluateDraftInput) => Promise<EvaluationVerdict> | EvaluationVerdict;
}

// ─── Validation ──────────────────────────────────────────────────────────────

function validateOptions(options: EvaluatorOptimizerOptions): void {
  if (options.task.trim().length === 0) throw new Error("task must not be empty");
  if (options.criteria.length === 0) throw new Error("criteria must contain at least one item");
  if (options.criteria.length > 10) throw new Error("criteria must not exceed 10 items");
  const maxRounds = options.max_rounds ?? 3;
  if (maxRounds < 1 || maxRounds > 5) throw new Error("max_rounds must be between 1 and 5");
}

// ─── Core loop ───────────────────────────────────────────────────────────────

/**
 * Runs the evaluator-optimizer loop.
 *
 * Each round:
 *   1. Generate a draft (with prior draft + critique injected if retrying).
 *   2. Evaluate the draft against all criteria.
 *   3. If passed → stop and return the accepted draft.
 *   4. If round == max_rounds → stop and return best-effort draft with passed: false.
 *   5. Otherwise → inject critique into next round.
 *
 * The critique_log accumulates every round's draft and verdict.
 * Critique history is never stripped — each retry receives the most recent critique.
 */
export async function runEvaluatorOptimizer(
  options: EvaluatorOptimizerOptions
): Promise<EvaluatorOptimizerResult> {
  validateOptions(options);

  const maxRounds = options.max_rounds ?? 3;
  const critiqueLog: CritiqueLogEntry[] = [];

  let priorDraft: string | undefined;
  let priorCritique: string | undefined;

  for (let round = 1; round <= maxRounds; round++) {
    // Step 1: Generate
    const generateInput: GenerateDraftInput = {
      task: options.task,
      round,
      ...(priorDraft !== undefined ? { prior_draft: priorDraft } : {}),
      ...(priorCritique !== undefined ? { critique: priorCritique } : {}),
    };
    const { draft } = await options.generate(generateInput);

    // Step 2: Evaluate
    const verdict = await options.evaluate({ draft, criteria: options.criteria });

    // Step 3: Log
    critiqueLog.push({ round, draft, verdict, passed: verdict.passed });

    // Step 4: Check exit — evaluation_passed
    if (verdict.passed) {
      return {
        output: draft,
        rounds: round,
        passed: true,
        critique_log: critiqueLog,
      };
    }

    // Step 5: Check exit — retry_budget_exhausted
    if (round === maxRounds) {
      return {
        output: draft,
        rounds: round,
        passed: false,
        critique_log: critiqueLog,
      };
    }

    // Step 6: Inject critique for next round
    priorDraft = draft;
    priorCritique = verdict.critique;
  }

  // Unreachable: loop always returns inside. Satisfies TypeScript exhaustiveness.
  /* istanbul ignore next */
  throw new Error("evaluator-optimizer loop exited without returning — this is a bug");
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Formats a result summary for human-readable output.
 * Useful for logging and debugging; not required for production use.
 */
export function formatResult(result: EvaluatorOptimizerResult): string {
  const status = result.passed ? "PASSED" : "FAILED (budget exhausted)";
  const lines = [
    `Evaluator-Optimizer: ${status} after ${String(result.rounds)} round(s)`,
    "",
  ];
  for (const entry of result.critique_log) {
    lines.push(`Round ${String(entry.round)}: ${entry.passed ? "pass" : "fail"}`);
    if (!entry.passed && entry.verdict.critique.length > 0) {
      lines.push(`  Critique: ${entry.verdict.critique}`);
    }
    for (const c of entry.verdict.per_criterion) {
      lines.push(`  [${c.passed ? "+" : "-"}] ${c.criterion}: ${c.note}`);
    }
  }
  lines.push("");
  lines.push(`Output: ${result.output}`);
  return lines.join("\n");
}
