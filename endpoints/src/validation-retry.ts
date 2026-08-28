import { createHash } from "node:crypto";
import type { z, ZodType } from "zod";

export type EndpointValidationRetryStatus = "completed" | "max_attempts" | "handler_error" | "invalid_options";

export interface EndpointValidationIssue {
  readonly path: string;
  readonly message: string;
}

export interface EndpointValidationAttemptReceipt {
  readonly attempt: number;
  readonly ok: boolean;
  readonly issue_count: number;
  readonly output_hash?: string;
}

export interface EndpointValidationRetryContext {
  readonly attempt: number;
  readonly input: unknown;
  readonly previousIssues: readonly EndpointValidationIssue[];
  readonly feedback?: string;
}

type MaybePromise<T> = T | Promise<T>;

export type EndpointValidationRetryHandler = (context: EndpointValidationRetryContext) => MaybePromise<unknown>;
export type EndpointValidationFeedbackBuilder = (issues: readonly EndpointValidationIssue[]) => string;

export interface RunValidatedEndpointHandlerOptions<Output> {
  readonly outputSchema: ZodType<Output>;
  readonly maxAttempts?: number;
  readonly traceId?: string;
  readonly now?: () => Date;
  readonly feedbackBuilder?: EndpointValidationFeedbackBuilder;
}

export interface EndpointValidationRetryReceipt {
  readonly ok: boolean;
  readonly status: EndpointValidationRetryStatus;
  readonly trace_id: string;
  readonly attempts: number;
  readonly started_at: string;
  readonly completed_at: string;
  readonly input_hash: string;
  readonly final_output_hash?: string;
  readonly validation_issue_count: number;
  readonly attempt_receipts: readonly EndpointValidationAttemptReceipt[];
  readonly message?: string;
}

export type EndpointValidationRetryResult<Output> =
  | {
      readonly ok: true;
      readonly status: "completed";
      readonly output: Output;
      readonly receipt: EndpointValidationRetryReceipt;
    }
  | {
      readonly ok: false;
      readonly status: "max_attempts" | "handler_error" | "invalid_options";
      readonly issues: readonly EndpointValidationIssue[];
      readonly receipt: EndpointValidationRetryReceipt;
    };

function sha256Json(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function defaultFeedbackBuilder(issues: readonly EndpointValidationIssue[]): string {
  const rendered = issues
    .map((issue) => `${issue.path || "<root>"}: ${issue.message}`)
    .join("; ");
  return `Return output that satisfies the endpoint output schema. Validation errors: ${rendered}`;
}

function normalizeIssues(error: z.ZodError): readonly EndpointValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
}

function buildReceipt(input: {
  readonly ok: boolean;
  readonly status: EndpointValidationRetryStatus;
  readonly traceId: string;
  readonly attempts: number;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly inputHash: string;
  readonly finalOutput?: unknown;
  readonly validationIssueCount: number;
  readonly attemptReceipts: readonly EndpointValidationAttemptReceipt[];
  readonly message?: string;
}): EndpointValidationRetryReceipt {
  return {
    ok: input.ok,
    status: input.status,
    trace_id: input.traceId,
    attempts: input.attempts,
    started_at: input.startedAt,
    completed_at: input.completedAt,
    input_hash: input.inputHash,
    ...(input.finalOutput === undefined ? {} : { final_output_hash: sha256Json(input.finalOutput) }),
    validation_issue_count: input.validationIssueCount,
    attempt_receipts: input.attemptReceipts,
    ...(input.message === undefined ? {} : { message: input.message }),
  };
}

/**
 * Run a provider/application handler until its output satisfies the declared
 * endpoint output schema, or until a retry budget is exhausted.
 *
 * The primitive is intentionally provider-agnostic. SoulForge owns the boundary:
 * malformed outputs become structured feedback for the next attempt, receipts
 * contain only hashes/issue counts, and exhausted retries fail closed rather than
 * letting prose-shaped or partial data escape as an endpoint response.
 */
export async function runValidatedEndpointHandler<Output>(
  input: unknown,
  handler: EndpointValidationRetryHandler,
  options: RunValidatedEndpointHandlerOptions<Output>
): Promise<EndpointValidationRetryResult<Output>> {
  const maxAttempts = options.maxAttempts ?? 2;
  const now = options.now ?? (() => new Date());
  const feedbackBuilder = options.feedbackBuilder ?? defaultFeedbackBuilder;
  const startedAt = now().toISOString();
  const inputHash = sha256Json(input);
  const traceId = options.traceId ?? `validation-retry:${sha256Json({ input, startedAt }).slice(0, 16)}`;
  const attemptReceipts: EndpointValidationAttemptReceipt[] = [];
  let previousIssues: readonly EndpointValidationIssue[] = [];
  let feedback: string | undefined;

  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    const completedAt = now().toISOString();
    return {
      ok: false,
      status: "invalid_options",
      issues: [{ path: "maxAttempts", message: "maxAttempts must be a positive integer" }],
      receipt: buildReceipt({ ok: false, status: "invalid_options", traceId, attempts: 0, startedAt, completedAt, inputHash, validationIssueCount: 1, attemptReceipts, message: "maxAttempts must be a positive integer" }),
    };
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let rawOutput: unknown;
    try {
      const context: EndpointValidationRetryContext = {
        attempt,
        input,
        previousIssues,
        ...(feedback === undefined ? {} : { feedback }),
      };
      rawOutput = await handler(context);
    } catch (error: unknown) {
      const completedAt = now().toISOString();
      const message = error instanceof Error ? error.message : "handler failed";
      return {
        ok: false,
        status: "handler_error",
        issues: previousIssues,
        receipt: buildReceipt({ ok: false, status: "handler_error", traceId, attempts: attempt, startedAt, completedAt, inputHash, validationIssueCount: previousIssues.length, attemptReceipts, message }),
      };
    }

    const parsed = options.outputSchema.safeParse(rawOutput);
    if (parsed.success) {
      attemptReceipts.push({ attempt, ok: true, issue_count: 0, output_hash: sha256Json(parsed.data) });
      const completedAt = now().toISOString();
      return {
        ok: true,
        status: "completed",
        output: parsed.data,
        receipt: buildReceipt({ ok: true, status: "completed", traceId, attempts: attempt, startedAt, completedAt, inputHash, finalOutput: parsed.data, validationIssueCount: 0, attemptReceipts }),
      };
    }

    previousIssues = normalizeIssues(parsed.error);
    attemptReceipts.push({ attempt, ok: false, issue_count: previousIssues.length });
    feedback = feedbackBuilder(previousIssues);
  }

  const completedAt = now().toISOString();
  return {
    ok: false,
    status: "max_attempts",
    issues: previousIssues,
    receipt: buildReceipt({ ok: false, status: "max_attempts", traceId, attempts: maxAttempts, startedAt, completedAt, inputHash, validationIssueCount: previousIssues.length, attemptReceipts, message: "output validation failed after retry budget" }),
  };
}
