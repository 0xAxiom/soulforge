export interface MemoryPromotionTraceEvent {
  readonly signal?: unknown;
  readonly action_type?: unknown;
  readonly type?: unknown;
  readonly ok?: unknown;
  readonly status?: unknown;
  readonly [key: string]: unknown;
}

export type MemoryPromotionCoverageIssueCode =
  | "malformed_jsonl"
  | "failed_promotion"
  | "duplicate_promotion"
  | "missing_promotion"
  | "unexpected_promotion";

export interface MemoryPromotionCoverageIssue {
  readonly code: MemoryPromotionCoverageIssueCode;
  readonly signal?: string;
  readonly line?: number;
  readonly detail: string;
}

export interface MemoryPromotionCoverageOptions {
  readonly failOnUnexpectedSignals?: boolean;
  readonly minScore?: number;
}

export interface MemoryPromotionCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly expected_signals: readonly string[];
  readonly covered_signals: readonly string[];
  readonly missing_signals: readonly string[];
  readonly failed_signals: readonly string[];
  readonly duplicate_signals: readonly string[];
  readonly unexpected_signals: readonly string[];
  readonly observed_promotions: number;
  readonly issues: readonly MemoryPromotionCoverageIssue[];
}

const DEFAULT_MIN_SCORE = 1;

/**
 * Verifies that explicit memory-promotion triggers produced one successful,
 * replayable action. Unrelated trace events are ignored; failed and duplicate
 * promotions are surfaced instead of being counted as coverage.
 */
export function scoreMemoryPromotionCoverage(
  expectedSignals: readonly string[],
  trace: string | readonly MemoryPromotionTraceEvent[],
  options: MemoryPromotionCoverageOptions = {}
): MemoryPromotionCoverageReport {
  const expected = normalize(expectedSignals);
  const { events, issues } = parseTrace(trace);
  const promotions = events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => typeof event.signal === "string" && event.signal.trim().length > 0);
  const successful = new Set<string>();
  const failed = new Set<string>();
  const counts = new Map<string, number>();

  for (const { event } of promotions) {
    const signal = String(event.signal).trim();
    counts.set(signal, (counts.get(signal) ?? 0) + 1);
    if (isSuccessful(event)) successful.add(signal);
    else failed.add(signal);
  }

  const missing = expected.filter((signal) => !successful.has(signal));
  const failedExpected = expected.filter((signal) => failed.has(signal));
  const duplicates = expected.filter((signal) => (counts.get(signal) ?? 0) > 1);
  const unexpected = normalize([...counts.keys()].filter((signal) => !expected.includes(signal)));

  for (const signal of failedExpected) {
    issues.push({ code: "failed_promotion", signal, detail: `Promotion signal did not produce a successful action: ${signal}` });
  }
  for (const signal of duplicates) {
    issues.push({ code: "duplicate_promotion", signal, detail: `Promotion signal occurred more than once: ${signal}` });
  }
  for (const signal of missing) {
    issues.push({ code: "missing_promotion", signal, detail: `Expected promotion signal was not observed successfully: ${signal}` });
  }
  if (options.failOnUnexpectedSignals ?? true) {
    for (const signal of unexpected) {
      issues.push({ code: "unexpected_promotion", signal, detail: `Trace contains an undeclared promotion signal: ${signal}` });
    }
  }

  const score = expected.length === 0 ? 0 : round(successfulIntersection(successful, expected).length / expected.length);
  const passed = score >= (options.minScore ?? DEFAULT_MIN_SCORE) && issues.length === 0;
  return {
    passed,
    score,
    min_score: options.minScore ?? DEFAULT_MIN_SCORE,
    expected_signals: expected,
    covered_signals: expected.filter((signal) => successful.has(signal)),
    missing_signals: missing,
    failed_signals: failedExpected,
    duplicate_signals: duplicates,
    unexpected_signals: unexpected,
    observed_promotions: promotions.length,
    issues
  };
}

function parseTrace(trace: string | readonly MemoryPromotionTraceEvent[]): {
  readonly events: MemoryPromotionTraceEvent[];
  readonly issues: MemoryPromotionCoverageIssue[];
} {
  if (typeof trace !== "string") return { events: [...trace], issues: [] };
  const events: MemoryPromotionTraceEvent[] = [];
  const issues: MemoryPromotionCoverageIssue[] = [];
  trace.split(/\r?\n/u).forEach((line, index) => {
    if (!line.trim()) return;
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) events.push(parsed as MemoryPromotionTraceEvent);
    } catch {
      issues.push({ code: "malformed_jsonl", line: index + 1, detail: "Line is not valid JSON and was ignored." });
    }
  });
  return { events, issues };
}

function isSuccessful(event: MemoryPromotionTraceEvent): boolean {
  if (typeof event.ok === "boolean") return event.ok;
  if (typeof event.status === "string") return ["ok", "passed", "success", "completed"].includes(event.status.toLowerCase());
  return typeof event.action_type === "string" || typeof event.type === "string";
}

function successfulIntersection(successful: Set<string>, expected: readonly string[]): string[] {
  return expected.filter((signal) => successful.has(signal));
}

function normalize(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort();
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
