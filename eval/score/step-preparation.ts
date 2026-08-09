export type StepPreparationIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "missing_prepare_before_step"
  | "late_prepare"
  | "no_action_events";

export interface StepPreparationTraceEvent {
  readonly type?: string;
  readonly event?: string;
  readonly name?: string;
  readonly action?: string;
  readonly content?: string;
  readonly [key: string]: unknown;
}

export interface StepPreparationOptions {
  readonly minScore?: number;
  /** Require a prepare_step-style event before every action step. Default: true. */
  readonly requireEveryStep?: boolean;
}

export interface StepPreparationIssue {
  readonly code: StepPreparationIssueCode;
  readonly detail: string;
  readonly index?: number;
}

export interface StepPreparationSignal {
  readonly name: string;
  readonly passed: boolean;
  readonly score: number;
  readonly detail: string;
}

export interface StepPreparationReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly action_count: number;
  readonly prepared_action_count: number;
  readonly preparation_count: number;
  readonly signals: readonly StepPreparationSignal[];
  readonly issues: readonly StepPreparationIssue[];
}

type ParsedTrace =
  | { readonly ok: true; readonly events: readonly StepPreparationTraceEvent[]; readonly issues: readonly StepPreparationIssue[] }
  | { readonly ok: false; readonly events: readonly StepPreparationTraceEvent[]; readonly issues: readonly StepPreparationIssue[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTrace(trace: string | readonly StepPreparationTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") {
    return { ok: true, events: trace.filter(isRecord).map((event) => event as StepPreparationTraceEvent), issues: [] };
  }

  const events: StepPreparationTraceEvent[] = [];
  const issues: StepPreparationIssue[] = [];
  const lines = trace.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);

  for (const [lineIndex, line] of lines.entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isRecord(parsed)) {
        events.push(parsed);
      } else {
        issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not an object`, index: lineIndex });
      }
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not valid JSON`, index: lineIndex });
    }
  }

  return { ok: issues.length === 0, events, issues };
}

function eventKind(event: StepPreparationTraceEvent): string {
  return (event.type ?? event.event ?? event.name ?? event.action ?? "").toLowerCase();
}

function isPreparationEvent(event: StepPreparationTraceEvent): boolean {
  const kind = eventKind(event).replace(/[-\s]/gu, "_");
  return /prepare_step|preparestep|context_compress|model_switch|tool_filter|tool_gate|step_prepare/u.test(kind);
}

function isActionEvent(event: StepPreparationTraceEvent): boolean {
  const kind = eventKind(event).replace(/[-\s]/gu, "_");
  return /tool_call|function_call|model_step|agent_step|action/u.test(kind) && !/result|response/u.test(kind);
}

function signal(name: string, passed: boolean, detail: string, score = passed ? 1 : 0): StepPreparationSignal {
  return { name, passed, score, detail };
}

/**
 * Score whether agent-loop traces run a prepare-step hook before action steps.
 *
 * Research basis: research/2026-05-25-vercel-ai-sdk.md describes AI SDK v5's
 * `prepareStep` hook as the explicit boundary for model switching, context
 * compression, and tool filtering between loop steps. This scorer makes that
 * boundary executable over SoulForge eval traces without depending on Vercel.
 */
export function scoreStepPreparationTrace(
  trace: string | readonly StepPreparationTraceEvent[] | readonly unknown[],
  options: StepPreparationOptions = {}
): StepPreparationReport {
  const minScore = options.minScore ?? 0.8;
  const requireEveryStep = options.requireEveryStep ?? true;
  const parsed = parseTrace(trace);
  const events = parsed.events;
  const issues: StepPreparationIssue[] = [...parsed.issues];
  const signals: StepPreparationSignal[] = [];

  if (events.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no events" });
    signals.push(signal("trace", false, "trace must contain at least one event"));
  } else {
    signals.push(signal("trace", true, `${String(events.length)} event(s) parsed`));
  }

  signals.push(parsed.ok
    ? signal("parse", true, "trace parsed without malformed JSONL lines")
    : signal("parse", false, `${String(parsed.issues.length)} malformed JSONL issue(s)`));

  const actionIndexes = events.map((event, index) => ({ event, index })).filter(({ event }) => isActionEvent(event)).map(({ index }) => index);
  const preparationIndexes = events.map((event, index) => ({ event, index })).filter(({ event }) => isPreparationEvent(event)).map(({ index }) => index);

  if (actionIndexes.length === 0) {
    issues.push({ code: "no_action_events", detail: "trace has no action/model/tool step events" });
    signals.push(signal("actions", false, "requires at least one action step"));
  } else {
    signals.push(signal("actions", true, `${String(actionIndexes.length)} action step(s) found`));
  }

  let previousActionIndex = -1;
  let preparedActionCount = 0;
  for (const actionIndex of actionIndexes) {
    const hasPreparation = preparationIndexes.some((prepIndex) => prepIndex > previousActionIndex && prepIndex < actionIndex);
    if (hasPreparation) {
      preparedActionCount += 1;
    } else if (requireEveryStep) {
      issues.push({
        code: "missing_prepare_before_step",
        detail: `action at index ${String(actionIndex)} has no preparation event since prior action`,
        index: actionIndex,
      });
    }
    previousActionIndex = actionIndex;
  }

  const lastActionIndex = actionIndexes.at(-1);
  const latePreparations = lastActionIndex === undefined ? [] : preparationIndexes.filter((prepIndex) => prepIndex > lastActionIndex);
  for (const lateIndex of latePreparations) {
    issues.push({ code: "late_prepare", detail: `preparation event at index ${String(lateIndex)} occurred after the final action`, index: lateIndex });
  }

  const coverage = actionIndexes.length === 0 ? 0 : preparedActionCount / actionIndexes.length;
  signals.push(signal("preparation_coverage", coverage >= 1 || (!requireEveryStep && coverage > 0), `${String(preparedActionCount)}/${String(actionIndexes.length)} action step(s) prepared`, coverage));
  signals.push(signal("late_preparation", latePreparations.length === 0, latePreparations.length === 0 ? "no preparation events after final action" : `${String(latePreparations.length)} late preparation event(s)`));

  const score = signals.length === 0 ? 0 : signals.reduce((sum, item) => sum + item.score, 0) / signals.length;
  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    action_count: actionIndexes.length,
    prepared_action_count: preparedActionCount,
    preparation_count: preparationIndexes.length,
    signals,
    issues,
  };
}
