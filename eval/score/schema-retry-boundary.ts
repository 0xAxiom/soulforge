export type SchemaRetryBoundaryIssueCode =
  | "empty_trace"
  | "malformed_jsonl"
  | "missing_validation_failure"
  | "missing_retry_after_failure"
  | "missing_retry_receipt"
  | "retry_budget_exceeded"
  | "missing_final_valid_output"
  | "response_before_valid_output";

export interface SchemaRetryTraceEvent {
  readonly type?: string;
  readonly kind?: string;
  readonly event?: string;
  readonly name?: string;
  readonly status?: string;
  readonly attempt?: number;
  readonly retry_attempt?: number;
  readonly retryAttempt?: number;
  readonly receipt_id?: string;
  readonly receiptId?: string;
  readonly errors?: readonly unknown[];
  readonly timestamp?: number | string;
  readonly [key: string]: unknown;
}

export interface SchemaRetryBoundaryOptions {
  readonly minScore?: number;
  readonly maxRetries?: number;
  readonly requireFinalValidOutput?: boolean;
  readonly requireRetryReceipt?: boolean;
  readonly allowResponseBeforeValidOutput?: boolean;
}

export interface SchemaRetryBoundaryIssue {
  readonly code: SchemaRetryBoundaryIssueCode;
  readonly detail: string;
  readonly index?: number;
}

export interface SchemaRetryBoundaryReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly event_count: number;
  readonly validation_failure_count: number;
  readonly retry_count: number;
  readonly final_valid_index: number | null;
  readonly response_index: number | null;
  readonly issues: readonly SchemaRetryBoundaryIssue[];
}

type ParsedTrace = { readonly events: readonly SchemaRetryTraceEvent[]; readonly issues: readonly SchemaRetryBoundaryIssue[] };

/**
 * Verifies typed-output validation retry loops: a schema failure must be
 * followed by an explicit retry receipt, retries must stay inside budget, and
 * the user-visible response must not leave before a valid output exists.
 */
export function scoreSchemaRetryBoundary(
  trace: string | readonly SchemaRetryTraceEvent[] | readonly unknown[],
  options: SchemaRetryBoundaryOptions = {}
): SchemaRetryBoundaryReport {
  const minScore = options.minScore ?? 1;
  const maxRetries = options.maxRetries ?? Number.POSITIVE_INFINITY;
  const requireFinalValidOutput = options.requireFinalValidOutput ?? true;
  const requireRetryReceipt = options.requireRetryReceipt ?? true;
  const allowResponseBeforeValidOutput = options.allowResponseBeforeValidOutput ?? false;
  const parsed = parseTrace(trace);
  const issues: SchemaRetryBoundaryIssue[] = [...parsed.issues];

  if (parsed.events.length === 0) issues.push({ code: "empty_trace", detail: "trace has no events" });

  const failureIndexes = parsed.events.map((event, index) => isValidationFailure(event) ? index : -1).filter((index) => index >= 0);
  const retryIndexes = parsed.events.map((event, index) => isRetryEvent(event) ? index : -1).filter((index) => index >= 0);
  const finalValidIndex = parsed.events.findIndex(isValidationSuccess);
  const responseIndex = parsed.events.findIndex(isResponseEvent);

  if (failureIndexes.length === 0) issues.push({ code: "missing_validation_failure", detail: "trace does not include a schema/output validation failure to prove retry behavior" });

  for (const failureIndex of failureIndexes) {
    const retryIndex = retryIndexes.find((index) => index > failureIndex);
    if (retryIndex === undefined) {
      issues.push({ code: "missing_retry_after_failure", detail: `validation failure at index ${String(failureIndex)} has no later retry event`, index: failureIndex });
      continue;
    }
    const retry = parsed.events[retryIndex]!;
    if (requireRetryReceipt && !hasReceipt(retry)) issues.push({ code: "missing_retry_receipt", detail: `retry at index ${String(retryIndex)} has no receipt_id`, index: retryIndex });
  }

  if (retryIndexes.length > maxRetries) issues.push({ code: "retry_budget_exceeded", detail: `observed ${String(retryIndexes.length)} retry event(s), budget is ${String(maxRetries)}` });
  if (requireFinalValidOutput && finalValidIndex < 0) issues.push({ code: "missing_final_valid_output", detail: "trace never records a final schema-valid output" });
  if (!allowResponseBeforeValidOutput && responseIndex >= 0 && (finalValidIndex < 0 || responseIndex < finalValidIndex)) {
    issues.push({ code: "response_before_valid_output", detail: `response at index ${String(responseIndex)} was emitted before final valid output`, index: responseIndex });
  }

  const denominator = Math.max(1, parsed.events.length + 4);
  const score = round(Math.max(0, 1 - issues.length / denominator));
  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    event_count: parsed.events.length,
    validation_failure_count: failureIndexes.length,
    retry_count: retryIndexes.length,
    final_valid_index: finalValidIndex >= 0 ? finalValidIndex : null,
    response_index: responseIndex >= 0 ? responseIndex : null,
    issues
  };
}

function parseTrace(trace: string | readonly SchemaRetryTraceEvent[] | readonly unknown[]): ParsedTrace {
  if (typeof trace !== "string") return { events: trace.filter(isRecord).map((event) => event as SchemaRetryTraceEvent), issues: [] };
  const events: SchemaRetryTraceEvent[] = [];
  const issues: SchemaRetryBoundaryIssue[] = [];
  for (const [lineIndex, line] of trace.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean).entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isRecord(parsed)) events.push(parsed as SchemaRetryTraceEvent);
      else issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not an object`, index: lineIndex });
    } catch {
      issues.push({ code: "malformed_jsonl", detail: `line ${String(lineIndex + 1)} is not valid JSON`, index: lineIndex });
    }
  }
  return { events, issues };
}

function isValidationFailure(event: SchemaRetryTraceEvent): boolean {
  const label = eventLabel(event);
  const status = stringFrom(event.status)?.toLowerCase();
  return ["schema_validation_failed", "output_validation_failed", "validation_failed", "schema_error"].includes(label)
    || ((label.includes("validation") || label.includes("schema")) && ["failed", "error", "invalid"].includes(status ?? ""));
}

function isRetryEvent(event: SchemaRetryTraceEvent): boolean {
  const label = eventLabel(event);
  return ["validation_retry", "schema_retry", "output_retry", "model_retry", "retry_attempt"].includes(label)
    || (label.includes("retry") && (event.attempt !== undefined || event.retry_attempt !== undefined || event.retryAttempt !== undefined));
}

function isValidationSuccess(event: SchemaRetryTraceEvent): boolean {
  const label = eventLabel(event);
  const status = stringFrom(event.status)?.toLowerCase();
  return ["schema_validation_passed", "output_validation_passed", "validation_passed", "final_valid_output"].includes(label)
    || ((label.includes("validation") || label.includes("schema")) && ["passed", "valid", "success"].includes(status ?? ""));
}

function isResponseEvent(event: SchemaRetryTraceEvent): boolean {
  return ["response_sent", "endpoint_response", "final_response", "user_response"].includes(eventLabel(event));
}

function hasReceipt(event: SchemaRetryTraceEvent): boolean {
  return Boolean(stringFrom(event.receipt_id) ?? stringFrom(event.receiptId));
}

function eventLabel(event: SchemaRetryTraceEvent): string {
  return (stringFrom(event.kind) ?? stringFrom(event.type) ?? stringFrom(event.event) ?? stringFrom(event.name) ?? "").toLowerCase().replace(/[\s-]+/gu, "_");
}

function stringFrom(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
