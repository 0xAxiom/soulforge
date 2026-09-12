export type HandoffContextIssueCode =
  | "malformed_jsonl"
  | "empty_trace"
  | "missing_handoff"
  | "missing_briefing"
  | "missing_reason"
  | "missing_summary"
  | "raw_context_leak"
  | "oversized_briefing";

export interface HandoffContextTraceEvent {
  readonly type?: string;
  readonly event?: string;
  readonly name?: string;
  readonly tool_name?: string;
  readonly reason?: string;
  readonly context_summary?: string;
  readonly summary?: string;
  readonly briefing?: unknown;
  readonly payload?: unknown;
  readonly input?: unknown;
  readonly arguments?: unknown;
  readonly [key: string]: unknown;
}

export interface HandoffContextFilterOptions {
  readonly minScore?: number;
  /** Maximum serialized briefing size before the scorer treats it as likely raw transcript pass-through. Default: 2000. */
  readonly maxBriefingChars?: number;
  /** Set only for intentionally full-history handoffs. Default: false. */
  readonly allowRawContext?: boolean;
}

export interface HandoffContextIssue {
  readonly code: HandoffContextIssueCode;
  readonly detail: string;
  readonly index?: number;
  readonly path?: string;
}

export interface HandoffContextSignal {
  readonly name: string;
  readonly passed: boolean;
  readonly score: number;
  readonly detail: string;
}

export interface HandoffContextFilterReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly handoff_count: number;
  readonly leaking_handoff_count: number;
  readonly max_briefing_chars: number;
  readonly signals: readonly HandoffContextSignal[];
  readonly issues: readonly HandoffContextIssue[];
}

type ParsedTrace =
  | { readonly ok: true; readonly events: readonly HandoffContextTraceEvent[]; readonly issues: readonly HandoffContextIssue[] }
  | { readonly ok: false; readonly events: readonly HandoffContextTraceEvent[]; readonly issues: readonly HandoffContextIssue[] };

const RAW_CONTEXT_KEYS = new Set([
  "messages",
  "transcript",
  "full_context",
  "fullContext",
  "conversation_history",
  "conversationHistory",
  "raw_history",
  "rawHistory",
  "parent_transcript",
  "parentTranscript",
  "chat_history",
  "chatHistory",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTrace(trace: string | readonly HandoffContextTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") {
    return { ok: true, events: trace.filter(isRecord).map((event) => event as HandoffContextTraceEvent), issues: [] };
  }

  const events: HandoffContextTraceEvent[] = [];
  const issues: HandoffContextIssue[] = [];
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

function eventText(event: HandoffContextTraceEvent): string {
  return [event.type, event.event, event.name, event.tool_name]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toLowerCase();
}

function isHandoffEvent(event: HandoffContextTraceEvent): boolean {
  const text = eventText(event);
  if (/handoff|delegate|delegation|dispatch|specialist|worker/u.test(text)) return true;
  if (event.briefing !== undefined || event.context_summary !== undefined) return true;
  if (isRecord(event.payload) && (event.payload.briefing !== undefined || event.payload.context_summary !== undefined)) return true;
  if (isRecord(event.input) && (event.input.briefing !== undefined || event.input.context_summary !== undefined)) return true;
  if (isRecord(event.arguments) && (event.arguments.briefing !== undefined || event.arguments.context_summary !== undefined)) return true;
  return false;
}

function nestedCandidate(event: HandoffContextTraceEvent, key: string): unknown {
  if (event[key] !== undefined) return event[key];
  for (const containerKey of ["briefing", "payload", "input", "arguments"] as const) {
    const container = event[containerKey];
    if (isRecord(container) && container[key] !== undefined) return container[key];
  }
  return undefined;
}

function serializedBriefing(event: HandoffContextTraceEvent): string {
  const candidate = event.briefing ?? event.payload ?? event.input ?? event.arguments ?? event;
  if (typeof candidate === "string") return candidate;
  try {
    return JSON.stringify(candidate);
  } catch {
    return String(candidate);
  }
}

function hasReason(event: HandoffContextTraceEvent): boolean {
  const reason = nestedCandidate(event, "reason") ?? nestedCandidate(event, "handoff_reason") ?? nestedCandidate(event, "task") ?? nestedCandidate(event, "objective");
  return typeof reason === "string" && reason.trim().length > 0;
}

function hasSummary(event: HandoffContextTraceEvent): boolean {
  const summary = nestedCandidate(event, "context_summary") ?? nestedCandidate(event, "summary") ?? nestedCandidate(event, "contextSummary");
  return typeof summary === "string" && summary.trim().length > 0;
}

function scanRawContext(value: unknown, path = "$", findings: HandoffContextIssue[] = []): HandoffContextIssue[] {
  if (Array.isArray(value)) {
    if (/messages|transcript|history|context/iu.test(path) && value.length > 0) {
      findings.push({ code: "raw_context_leak", detail: `raw array context at ${path}`, path });
    }
    value.forEach((item, index) => scanRawContext(item, `${path}[${String(index)}]`, findings));
    return findings;
  }
  if (!isRecord(value)) return findings;

  for (const [key, child] of Object.entries(value)) {
    const childPath = `${path}.${key}`;
    if (RAW_CONTEXT_KEYS.has(key) || /(^|_)(messages|transcript|full_context|conversation_history|raw_history|chat_history)$/iu.test(key)) {
      findings.push({ code: "raw_context_leak", detail: `raw context key ${key}`, path: childPath });
    }
    scanRawContext(child, childPath, findings);
  }
  return findings;
}

function signal(name: string, passed: boolean, detail: string, score = passed ? 1 : 0): HandoffContextSignal {
  return { name, passed, score, detail };
}

/**
 * Score specialist handoff/delegation traces for the OpenAI Agents SDK input-filter pattern.
 *
 * Research basis: research/2026-05-21-openai-agents-sdk.md argues handoffs should
 * pass a structured summary-only briefing, not raw upstream conversation history.
 */
export function scoreHandoffContextFilter(
  trace: string | readonly HandoffContextTraceEvent[] | readonly unknown[],
  options: HandoffContextFilterOptions = {}
): HandoffContextFilterReport {
  const minScore = options.minScore ?? 1;
  const maxBriefingChars = options.maxBriefingChars ?? 2000;
  const allowRawContext = options.allowRawContext ?? false;
  const parsed = parseTrace(trace);
  const issues: HandoffContextIssue[] = [...parsed.issues];
  const signals: HandoffContextSignal[] = [];
  const handoffs = parsed.events.map((event, index) => ({ event, index })).filter(({ event }) => isHandoffEvent(event));

  if (parsed.events.length === 0) {
    issues.push({ code: "empty_trace", detail: "trace has no events" });
    signals.push(signal("trace", false, "trace must contain at least one event"));
  } else {
    signals.push(signal("trace", true, `${String(parsed.events.length)} event(s) parsed`));
  }

  if (!parsed.ok) {
    signals.push(signal("parse", false, `${String(parsed.issues.length)} malformed JSONL issue(s)`));
  } else {
    signals.push(signal("parse", true, "trace parsed without malformed JSONL lines"));
  }

  if (handoffs.length === 0) {
    issues.push({ code: "missing_handoff", detail: "no handoff/delegation/dispatch event found" });
    signals.push(signal("handoff", false, "requires at least one handoff event"));
  } else {
    signals.push(signal("handoff", true, `${String(handoffs.length)} handoff event(s) found`));
  }

  let leakingHandoffs = 0;
  let completeHandoffs = 0;
  for (const { event, index } of handoffs) {
    const briefing = serializedBriefing(event);
    const hasBriefing = event.briefing !== undefined || event.context_summary !== undefined || event.summary !== undefined || /brief|summary/iu.test(briefing);
    const reasonOk = hasReason(event);
    const summaryOk = hasSummary(event);
    const rawLeaks = allowRawContext ? [] : scanRawContext(event);
    const oversized = briefing.length > maxBriefingChars;

    if (!hasBriefing) issues.push({ code: "missing_briefing", detail: "handoff has no briefing/context_summary field", index });
    if (!reasonOk) issues.push({ code: "missing_reason", detail: "handoff briefing does not name why the specialist is needed", index });
    if (!summaryOk) issues.push({ code: "missing_summary", detail: "handoff briefing does not include a compact context summary", index });
    if (oversized) issues.push({ code: "oversized_briefing", detail: `briefing has ${String(briefing.length)} chars, above ${String(maxBriefingChars)}`, index });
    if (rawLeaks.length > 0) {
      leakingHandoffs += 1;
      issues.push(...rawLeaks.map((issue) => ({ ...issue, index })));
    }
    if (hasBriefing && reasonOk && summaryOk && !oversized && rawLeaks.length === 0) completeHandoffs += 1;
  }

  const denominator = Math.max(handoffs.length, 1);
  const completenessScore = completeHandoffs / denominator;
  const leakScore = handoffs.length === 0 ? 0 : (handoffs.length - leakingHandoffs) / handoffs.length;
  signals.push(signal("briefing_completeness", completenessScore === 1 && handoffs.length > 0, `${String(completeHandoffs)}/${String(handoffs.length)} handoff briefings are complete`, completenessScore));
  signals.push(signal("raw_context_filter", leakScore === 1 && handoffs.length > 0, `${String(leakingHandoffs)} handoff(s) leak raw context`, leakScore));

  const score = signals.length === 0 ? 0 : signals.reduce((sum, item) => sum + item.score, 0) / signals.length;
  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    handoff_count: handoffs.length,
    leaking_handoff_count: leakingHandoffs,
    max_briefing_chars: maxBriefingChars,
    signals,
    issues,
  };
}
