/**
 * Side-Effect Completion Scorer
 *
 * Deterministically checks endpoint traces for the serverless-safe boundary:
 * required side effects such as receipt persistence, telemetry export, logging,
 * charging, or webhook dispatch must complete before the response is sent.
 *
 * This catches the common bug where a handler fires an async write/export and
 * returns immediately, leaving the platform free to freeze the process before
 * the durable receipt exists.
 */

export type SideEffectCompletionTraceEvent = Readonly<Record<string, unknown>>;

export type SideEffectCompletionIssueCode =
  | "malformed_jsonl"
  | "missing_response_event"
  | "missing_required_side_effect"
  | "side_effect_started_after_response"
  | "side_effect_completed_after_response"
  | "side_effect_failed_before_response"
  | "side_effect_uncompleted_before_response";

export interface SideEffectCompletionIssue {
  readonly code: SideEffectCompletionIssueCode;
  readonly event_index: number;
  readonly side_effect: string;
  readonly detail: string;
}

export interface SideEffectCompletionOptions {
  /** Side-effect names that must complete before response. If omitted, every observed start/complete event is tracked. */
  readonly requiredSideEffects?: readonly string[];
  /** Event types/names that indicate the HTTP/local response was sent. */
  readonly responseEventTypes?: readonly string[];
  /** Minimum score required to pass. Defaults to 1 because side-effect loss breaks receipts. */
  readonly minScore?: number;
}

export interface SideEffectCompletionSignal {
  readonly side_effect: string;
  readonly started_index: number | undefined;
  readonly completed_index: number | undefined;
  readonly failed_index: number | undefined;
  readonly required: boolean;
  readonly issue_count: number;
}

export interface SideEffectCompletionReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly event_count: number;
  readonly response_index: number | undefined;
  readonly side_effect_count: number;
  readonly completed_before_response_count: number;
  readonly issue_count: number;
  readonly issues: readonly SideEffectCompletionIssue[];
  readonly signals: readonly SideEffectCompletionSignal[];
}

const DEFAULT_MIN_SCORE = 1;
const DEFAULT_RESPONSE_EVENT_TYPES = new Set(["response_sent", "http_response", "respond", "handler_response"]);
const START_EVENT_TYPES = new Set(["side_effect_start", "side_effect_started", "async_write_start", "telemetry_export_start", "receipt_persist_start", "webhook_dispatch_start"]);
const COMPLETE_EVENT_TYPES = new Set(["side_effect_complete", "side_effect_completed", "async_write_complete", "telemetry_export_complete", "receipt_persist_complete", "webhook_dispatch_complete"]);
const FAIL_EVENT_TYPES = new Set(["side_effect_fail", "side_effect_failed", "async_write_failed", "telemetry_export_failed", "receipt_persist_failed", "webhook_dispatch_failed"]);

export function scoreSideEffectCompletion(
  trace: string | readonly SideEffectCompletionTraceEvent[],
  options: SideEffectCompletionOptions = {}
): SideEffectCompletionReport {
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  const parsed = normalizeTrace(trace);
  const issues: SideEffectCompletionIssue[] = [...parsed.issues];
  const responseTypes = new Set([
    ...DEFAULT_RESPONSE_EVENT_TYPES,
    ...(options.responseEventTypes ?? [])
  ].map((value) => value.toLowerCase()));
  const required = new Set((options.requiredSideEffects ?? []).map(normalizeName));
  const effects = new Map<string, MutableSignal>();
  let responseIndex: number | undefined;

  parsed.events.forEach((event, index) => {
    const eventName = extractEventName(event).toLowerCase();
    if (responseTypes.has(eventName)) {
      responseIndex = responseIndex ?? index;
      return;
    }

    const sideEffect = extractSideEffectName(event);
    if (sideEffect === undefined) return;
    const key = normalizeName(sideEffect);
    const signal = getSignal(effects, key, sideEffect, required.has(key));

    if (START_EVENT_TYPES.has(eventName)) {
      signal.started_index = signal.started_index ?? index;
      if (responseIndex !== undefined) {
        issues.push({
          code: "side_effect_started_after_response",
          event_index: index,
          side_effect: signal.side_effect,
          detail: "A side effect started after the response was already sent."
        });
      }
    }

    if (COMPLETE_EVENT_TYPES.has(eventName)) {
      signal.completed_index = signal.completed_index ?? index;
      if (responseIndex !== undefined && index > responseIndex) {
        issues.push({
          code: "side_effect_completed_after_response",
          event_index: index,
          side_effect: signal.side_effect,
          detail: "A side effect completed after the response was sent, so the durable receipt was not awaited."
        });
      }
    }

    if (FAIL_EVENT_TYPES.has(eventName)) {
      signal.failed_index = signal.failed_index ?? index;
      if (responseIndex === undefined || index < responseIndex) {
        issues.push({
          code: "side_effect_failed_before_response",
          event_index: index,
          side_effect: signal.side_effect,
          detail: "A required side effect failed before response and should have changed the handler result."
        });
      }
    }
  });

  if (responseIndex === undefined) {
    issues.push({
      code: "missing_response_event",
      event_index: -1,
      side_effect: "response",
      detail: "Trace did not include a response-sent event, so side-effect ordering cannot be proven."
    });
  }

  for (const name of required) {
    const signal = effects.get(name);
    if (signal === undefined) {
      issues.push({
        code: "missing_required_side_effect",
        event_index: -1,
        side_effect: name,
        detail: "Required side effect was not observed in the trace."
      });
      continue;
    }
    signal.required = true;
  }

  for (const signal of effects.values()) {
    const shouldRequireCompletion = signal.required || signal.started_index !== undefined;
    if (!shouldRequireCompletion) continue;
    if (signal.completed_index === undefined) {
      issues.push({
        code: "side_effect_uncompleted_before_response",
        event_index: signal.started_index ?? -1,
        side_effect: signal.side_effect,
        detail: "Side effect started or was required but no completion event was observed before response."
      });
      continue;
    }
    if (responseIndex !== undefined && signal.completed_index > responseIndex) {
      // already captured as completed-after-response; keep one primary ordering issue.
      continue;
    }
  }

  const signals = [...effects.values()].map((signal) => ({
    side_effect: signal.side_effect,
    started_index: signal.started_index,
    completed_index: signal.completed_index,
    failed_index: signal.failed_index,
    required: signal.required,
    issue_count: issues.filter((issue) => normalizeName(issue.side_effect) === normalizeName(signal.side_effect)).length
  }));
  const sideEffectCount = signals.length;
  const completedBeforeResponseCount = signals.filter((signal) =>
    signal.completed_index !== undefined && (responseIndex === undefined || signal.completed_index < responseIndex)
  ).length;
  const denominator = Math.max(1, Math.max(required.size, sideEffectCount) * 2 + 1);
  const score = round(Math.max(0, 1 - issues.length / denominator));

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    event_count: parsed.events.length,
    response_index: responseIndex,
    side_effect_count: sideEffectCount,
    completed_before_response_count: completedBeforeResponseCount,
    issue_count: issues.length,
    issues,
    signals
  };
}

interface MutableSignal {
  side_effect: string;
  started_index: number | undefined;
  completed_index: number | undefined;
  failed_index: number | undefined;
  required: boolean;
}

function getSignal(effects: Map<string, MutableSignal>, key: string, displayName: string, required: boolean): MutableSignal {
  const existing = effects.get(key);
  if (existing !== undefined) {
    existing.required = existing.required || required;
    return existing;
  }
  const signal: MutableSignal = {
    side_effect: displayName,
    started_index: undefined,
    completed_index: undefined,
    failed_index: undefined,
    required
  };
  effects.set(key, signal);
  return signal;
}

function normalizeTrace(trace: string | readonly SideEffectCompletionTraceEvent[]): {
  readonly events: readonly SideEffectCompletionTraceEvent[];
  readonly issues: readonly SideEffectCompletionIssue[];
} {
  if (typeof trace !== "string") return { events: trace, issues: [] };
  const events: SideEffectCompletionTraceEvent[] = [];
  const issues: SideEffectCompletionIssue[] = [];
  trace.split(/\r?\n/).filter((line) => line.trim().length > 0).forEach((line, index) => {
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed)) {
        events.push(parsed);
      } else {
        issues.push({ code: "malformed_jsonl", event_index: index, side_effect: "unknown", detail: "JSONL line did not parse to an object event." });
      }
    } catch (error: unknown) {
      issues.push({ code: "malformed_jsonl", event_index: index, side_effect: "unknown", detail: error instanceof Error ? error.message : "Unknown JSON parse error." });
    }
  });
  return { events, issues };
}

function extractEventName(event: SideEffectCompletionTraceEvent): string {
  return readString(event, ["type"]) ?? readString(event, ["event"]) ?? readString(event, ["kind"]) ?? "";
}

function extractSideEffectName(event: SideEffectCompletionTraceEvent): string | undefined {
  return readString(event, ["side_effect"])
    ?? readString(event, ["sideEffect"])
    ?? readString(event, ["name"])
    ?? readString(event, ["effect"])
    ?? readString(event, ["receipt", "side_effect"])
    ?? readString(event, ["receipt", "name"]);
}

function readString(value: unknown, path: readonly string[]): string | undefined {
  let current: unknown = value;
  for (const key of path) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return typeof current === "string" ? current : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
