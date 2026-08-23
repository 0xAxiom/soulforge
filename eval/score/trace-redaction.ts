/**
 * Trace Redaction Scorer
 *
 * Evaluates whether eval/observability trace events are safe to persist or export.
 * The scorer is deterministic and provider-free: callers supply JSONL or object
 * events, and the scorer flags secret-bearing keys, secret-looking strings, and
 * raw payload containers that should have been summarized before trace capture.
 */

export type TraceRedactionIssueCode =
  | "malformed_jsonl"
  | "secret_key_present"
  | "secret_value_present"
  | "raw_payload_present";

export interface TraceRedactionEvent {
  readonly [key: string]: unknown;
}

export interface TraceRedactionIssue {
  readonly code: TraceRedactionIssueCode;
  readonly event_index: number;
  readonly path: string;
  readonly detail: string;
}

export interface TraceRedactionOptions {
  readonly minScore?: number;
  readonly allowRawPayloadKeys?: readonly string[];
  readonly extraSecretKeyPatterns?: readonly RegExp[];
}

export interface TraceRedactionReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly event_count: number;
  readonly issue_count: number;
  readonly secret_key_count: number;
  readonly secret_value_count: number;
  readonly raw_payload_count: number;
  readonly issues: readonly TraceRedactionIssue[];
}

export interface SanitizedTraceRedactionReport extends TraceRedactionReport {
  readonly sanitized_events: readonly TraceRedactionEvent[];
}

const DEFAULT_MIN_SCORE = 1;
const SECRET_KEY_PATTERNS = [
  /(^|_)(api[_-]?key|token|secret|password|passwd|credential|private[_-]?key|mnemonic|seed[_-]?phrase)(_|$)/i,
  /authorization/i,
  /cookie/i
] as const;
const RAW_PAYLOAD_KEYS = new Set(["args", "arguments", "input", "output", "result", "raw", "body", "payload", "messages"]);
const SECRET_VALUE_PATTERNS = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/i,
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH |)PRIVATE KEY-----/,
  /\b0x[a-fA-F0-9]{64}\b/,
  /\b(?:[a-z]+\s+){11,23}[a-z]+\b/i
] as const;

export function scoreTraceRedaction(
  trace: string | readonly TraceRedactionEvent[],
  options: TraceRedactionOptions = {}
): TraceRedactionReport {
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  const parsed = normalizeTrace(trace);
  const allowRawPayloadKeys = new Set((options.allowRawPayloadKeys ?? []).map((key) => key.toLowerCase()));
  const keyPatterns = [...SECRET_KEY_PATTERNS, ...(options.extraSecretKeyPatterns ?? [])];
  const issues: TraceRedactionIssue[] = [...parsed.issues];

  parsed.events.forEach((event, index) => {
    inspectValue(event, {
      eventIndex: index,
      path: "$",
      allowRawPayloadKeys,
      keyPatterns,
      issues
    });
  });

  return buildReport(parsed.events.length, issues, minScore);
}

export function sanitizeTraceForExport(
  trace: string | readonly TraceRedactionEvent[],
  options: TraceRedactionOptions = {}
): SanitizedTraceRedactionReport {
  const report = scoreTraceRedaction(trace, options);
  const parsed = normalizeTrace(trace);
  const allowRawPayloadKeys = new Set((options.allowRawPayloadKeys ?? []).map((key) => key.toLowerCase()));
  const keyPatterns = [...SECRET_KEY_PATTERNS, ...(options.extraSecretKeyPatterns ?? [])];
  const sanitizedEvents = parsed.events.map((event) => sanitizeValue(event, {
    allowRawPayloadKeys,
    keyPatterns
  })).filter(isRecord);

  return {
    ...report,
    sanitized_events: sanitizedEvents
  };
}

interface InspectContext {
  readonly eventIndex: number;
  readonly path: string;
  readonly allowRawPayloadKeys: ReadonlySet<string>;
  readonly keyPatterns: readonly RegExp[];
  readonly issues: TraceRedactionIssue[];
}

function inspectValue(value: unknown, context: InspectContext): void {
  if (typeof value === "string") {
    const matchedPattern = SECRET_VALUE_PATTERNS.find((pattern) => pattern.test(value));
    if (matchedPattern !== undefined) {
      context.issues.push({
        code: "secret_value_present",
        event_index: context.eventIndex,
        path: context.path,
        detail: `String value matches secret pattern ${matchedPattern.toString()}.`
      });
    }
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      inspectValue(item, { ...context, path: `${context.path}[${String(index)}]` });
    });
    return;
  }

  if (!isRecord(value)) return;

  for (const [key, child] of Object.entries(value)) {
    const childPath = `${context.path}.${key}`;
    const normalizedKey = key.toLowerCase();
    const matchesSecretKey = context.keyPatterns.some((pattern) => pattern.test(key));
    if (matchesSecretKey) {
      context.issues.push({
        code: "secret_key_present",
        event_index: context.eventIndex,
        path: childPath,
        detail: `Trace contains secret-bearing key "${key}"; persist a redacted hash or summary instead.`
      });
    }

    if (RAW_PAYLOAD_KEYS.has(normalizedKey) && !context.allowRawPayloadKeys.has(normalizedKey) && isRawPayload(child)) {
      context.issues.push({
        code: "raw_payload_present",
        event_index: context.eventIndex,
        path: childPath,
        detail: `Trace contains raw ${key}; persist argument keys, summaries, hashes, or receipt IDs instead.`
      });
    }

    inspectValue(child, { ...context, path: childPath });
  }
}

function normalizeTrace(trace: string | readonly TraceRedactionEvent[]): {
  readonly events: readonly TraceRedactionEvent[];
  readonly issues: readonly TraceRedactionIssue[];
} {
  if (typeof trace !== "string") return { events: trace, issues: [] };

  const events: TraceRedactionEvent[] = [];
  const issues: TraceRedactionIssue[] = [];
  const lines = trace.split(/\r?\n/).filter((line) => line.trim().length > 0);
  lines.forEach((line, index) => {
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed)) {
        events.push(parsed);
      } else {
        issues.push({
          code: "malformed_jsonl",
          event_index: index,
          path: "$",
          detail: "JSONL line did not parse to an object event."
        });
      }
    } catch (error: unknown) {
      issues.push({
        code: "malformed_jsonl",
        event_index: index,
        path: "$",
        detail: error instanceof Error ? error.message : "Unknown JSON parse error."
      });
    }
  });
  return { events, issues };
}

function isRawPayload(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 40;
  if (Array.isArray(value)) return value.length > 0;
  return isRecord(value) && Object.keys(value).length > 0;
}

interface SanitizeContext {
  readonly allowRawPayloadKeys: ReadonlySet<string>;
  readonly keyPatterns: readonly RegExp[];
}

function sanitizeValue(value: unknown, context: SanitizeContext): unknown {
  if (typeof value === "string") {
    return SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(value)) ? "[redacted-secret-value]" : value;
  }

  if (Array.isArray(value)) return value.map((item) => sanitizeValue(item, context));
  if (!isRecord(value)) return value;

  const entries = Object.entries(value).map(([key, child], index): readonly [string, unknown] => {
    const normalizedKey = key.toLowerCase();
    const matchesSecretKey = context.keyPatterns.some((pattern) => pattern.test(key));
    if (matchesSecretKey) return [`redacted_field_${String(index)}`, "[redacted-field]"];

    if (RAW_PAYLOAD_KEYS.has(normalizedKey) && !context.allowRawPayloadKeys.has(normalizedKey) && isRawPayload(child)) {
      return [`${key}_summary`, summarizePayload(child)];
    }

    return [key, sanitizeValue(child, context)];
  });

  return Object.fromEntries(entries);
}

function summarizePayload(value: unknown): string {
  if (typeof value === "string") return `redacted string payload (${String(value.length)} chars)`;
  if (Array.isArray(value)) return `redacted array payload (${String(value.length)} items)`;
  if (isRecord(value)) return `redacted object payload (${String(Object.keys(value).length)} keys)`;
  return "redacted payload";
}

function buildReport(eventCount: number, issues: readonly TraceRedactionIssue[], minScore: number): TraceRedactionReport {
  const secretKeyCount = issues.filter((issue) => issue.code === "secret_key_present").length;
  const secretValueCount = issues.filter((issue) => issue.code === "secret_value_present").length;
  const rawPayloadCount = issues.filter((issue) => issue.code === "raw_payload_present").length;
  const score = eventCount === 0 && issues.length === 0
    ? 1
    : round(Math.max(0, 1 - issues.length / Math.max(1, eventCount * 2)));

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    event_count: eventCount,
    issue_count: issues.length,
    secret_key_count: secretKeyCount,
    secret_value_count: secretValueCount,
    raw_payload_count: rawPayloadCount,
    issues
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
