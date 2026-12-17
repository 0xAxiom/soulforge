export type ProductionEvaluatorIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "malformed_event"
  | "duplicate_turn"
  | "evaluator_error"
  | "fact_count_mismatch"
  | "signal_count_mismatch"
  | "fact_provenance_mismatch"
  | "signal_provenance_missing";

export type ProductionEvaluatorCoverageIssueCode = ProductionEvaluatorIssueCode;

export interface ProductionEvaluatorFact {
  readonly key?: string;
  readonly source_evaluator?: string;
  readonly session_id?: string;
  readonly turn_id?: string;
}

export interface ProductionEvaluatorSignal {
  readonly name?: string;
  readonly source_evaluator?: string;
}

export interface ProductionEvaluatorEvent {
  readonly session_id?: string;
  readonly turn_id?: string;
  readonly evaluator_count?: number;
  readonly facts_extracted?: number;
  readonly signals_emitted?: number;
  readonly facts?: readonly ProductionEvaluatorFact[];
  readonly signals?: readonly ProductionEvaluatorSignal[];
  readonly errors?: readonly { readonly name?: string; readonly error?: string }[];
}

export interface ProductionEvaluatorCoverageIssue {
  readonly code: ProductionEvaluatorIssueCode;
  readonly detail: string;
  readonly index?: number;
}

export interface ProductionEvaluatorCoverageOptions {
  readonly minScore?: number;
  readonly requireEvaluator?: boolean;
}

export interface ProductionEvaluatorCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly turn_count: number;
  readonly fact_count: number;
  readonly signal_count: number;
  readonly evaluator_error_count: number;
  readonly issues: readonly ProductionEvaluatorCoverageIssue[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFact(value: unknown): value is ProductionEvaluatorFact {
  return isRecord(value);
}

function isSignal(value: unknown): value is ProductionEvaluatorSignal {
  return isRecord(value);
}

function isEvaluatorError(value: unknown): value is { readonly name?: string; readonly error?: string } {
  return isRecord(value);
}

function parseTrace(trace: string | readonly ProductionEvaluatorEvent[] | readonly unknown[]): {
  events: ProductionEvaluatorEvent[];
  issues: ProductionEvaluatorCoverageIssue[];
} {
  if (typeof trace !== "string") {
    const issues: ProductionEvaluatorCoverageIssue[] = [];
    const events = trace.flatMap((value, index) => {
      if (!isRecord(value)) {
        issues.push({ code: "malformed_event", detail: `event ${String(index)} is not an object`, index });
        return [];
      }
      return [value];
    });
    return { events, issues };
  }

  const events: ProductionEvaluatorEvent[] = [];
  const issues: ProductionEvaluatorCoverageIssue[] = [];
  for (const [index, line] of trace.split(/\r?\n/u).map((value) => value.trim()).filter(Boolean).entries()) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (!isRecord(parsed)) {
        issues.push({ code: "malformed_jsonl", detail: `line ${String(index + 1)} is not an object`, index });
      } else {
        events.push(parsed);
      }
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(index + 1)} is not valid JSON`, index });
    }
  }
  return { events, issues };
}

/**
 * Verify post-response production evaluator receipts before they feed memory.
 * This is intentionally deterministic and model-free: counts, provenance,
 * duplicate turns, and evaluator failures are all observable at the boundary.
 */
export function scoreProductionEvaluatorCoverage(
  trace: string | readonly ProductionEvaluatorEvent[] | readonly unknown[],
  options: ProductionEvaluatorCoverageOptions = {},
): ProductionEvaluatorCoverageReport {
  const minScore = options.minScore ?? 1;
  const requireEvaluator = options.requireEvaluator ?? true;
  const parsed = parseTrace(trace);
  const issues = [...parsed.issues];
  const seenTurns = new Set<string>();
  let factCount = 0;
  let signalCount = 0;
  let evaluatorErrorCount = 0;
  let checks = 0;
  let passedChecks = 0;

  if (parsed.events.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no production evaluator events" });
  }

  for (const [index, event] of parsed.events.entries()) {
    const sessionId = typeof event.session_id === "string" ? event.session_id : undefined;
    const turnId = typeof event.turn_id === "string" ? event.turn_id : undefined;
    const turnKey = sessionId && turnId ? `${sessionId}:${turnId}` : undefined;
    if (!turnKey || typeof event.evaluator_count !== "number") {
      issues.push({ code: "malformed_event", detail: "event needs session_id, turn_id, and evaluator_count", index });
      continue;
    }
    if (seenTurns.has(turnKey)) issues.push({ code: "duplicate_turn", detail: `duplicate turn ${turnKey}`, index });
    seenTurns.add(turnKey);

    const facts = Array.isArray(event.facts) ? event.facts.filter(isFact) : [];
    const signals = Array.isArray(event.signals) ? event.signals.filter(isSignal) : [];
    const errors = Array.isArray(event.errors) ? event.errors.filter(isEvaluatorError) : [];
    factCount += facts.length;
    signalCount += signals.length;
    evaluatorErrorCount += errors.length;

    checks += 1;
    if (event.evaluator_count >= (requireEvaluator ? 1 : 0)) passedChecks += 1;
    if (event.facts_extracted !== facts.length) {
      issues.push({ code: "fact_count_mismatch", detail: `declared ${String(event.facts_extracted)} facts but received ${String(facts.length)}`, index });
    }
    if (event.signals_emitted !== signals.length) {
      issues.push({ code: "signal_count_mismatch", detail: `declared ${String(event.signals_emitted)} signals but received ${String(signals.length)}`, index });
    }
    if (errors.length > 0) {
      issues.push({ code: "evaluator_error", detail: `${String(errors.length)} evaluator error(s) recorded`, index });
    }
    for (const fact of facts) {
      if (fact.session_id !== sessionId || fact.turn_id !== turnId || typeof fact.source_evaluator !== "string" || fact.source_evaluator.length === 0) {
        issues.push({ code: "fact_provenance_mismatch", detail: "fact provenance does not match its turn or source evaluator", index });
      }
    }
    for (const signal of signals) {
      if (typeof signal.source_evaluator !== "string" || signal.source_evaluator.length === 0) {
        issues.push({ code: "signal_provenance_missing", detail: "signal is missing source_evaluator", index });
      }
    }
  }

  const score = checks === 0 ? 0 : passedChecks / checks;
  return {
    passed: issues.length === 0 && score >= minScore,
    score,
    min_score: minScore,
    turn_count: parsed.events.length,
    fact_count: factCount,
    signal_count: signalCount,
    evaluator_error_count: evaluatorErrorCount,
    issues,
  };
}
