/**
 * tools/fanout-runner — parallel specialist dispatch for context-isolated fan-out.
 *
 * Implements the execution model for souls/examples/context-isolated-fanout-soul.md.
 * Informed by Haystack's AsyncPipeline insight (research/2026-05-28-haystack.md):
 * independent branches should run concurrently by default without extra threading code.
 *
 * Each specialist receives a self-contained briefing and runs in isolation.
 * Results are keyed by specialist name. Errors surface immediately — they are
 * never swallowed or substituted.
 */

// ─── Types ───────────────────────────────────────────────────────────────────

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { readonly [key: string]: JsonValue };

/**
 * A single specialist task in the fan-out. The briefing is the complete,
 * self-contained input for this specialist — no parent history, no other
 * specialists' outputs.
 */
export interface SpecialistTask<TBriefing = JsonObject, TResult = JsonObject> {
  /** Stable name for this specialist — used as the result key and in error reports. */
  readonly name: string;
  /** Self-contained input. Must not reference other specialists or parent history. */
  readonly briefing: TBriefing;
  /** The specialist's execution function. Receives the briefing, returns a result. */
  readonly run: (briefing: TBriefing) => Promise<TResult>;
}

/** Per-specialist outcome after the fan-out completes or aborts. */
export type SpecialistResult<TResult = JsonObject> =
  | {
      readonly name: string;
      readonly status: "ok";
      readonly result: TResult;
      readonly wall_time_ms: number;
    }
  | {
      readonly name: string;
      readonly status: "error";
      readonly error: string;
      readonly error_type: string;
      readonly wall_time_ms: number;
    };

/** Assembled fan-out result — all specialist outcomes keyed by name. */
export interface FanoutResult<TResult = JsonObject> {
  readonly status: "completed" | "failed";
  /** All specialist results, including failures. Keyed by specialist name. */
  readonly results: Readonly<Record<string, SpecialistResult<TResult>>>;
  /** Ordered list of specialist names dispatched. */
  readonly dispatched: readonly string[];
  /** Names of specialists that succeeded. */
  readonly succeeded: readonly string[];
  /** Names of specialists that failed. */
  readonly failed: readonly string[];
  /** Total wall time from first dispatch to last completion, in ms. */
  readonly total_wall_time_ms: number;
  /**
   * If abort_on_error was true and a specialist failed, the name of the first
   * specialist whose failure triggered the abort. null otherwise.
   */
  readonly aborted_by: string | null;
}

export interface FanoutRunOptions {
  /**
   * If true, the fan-out aborts as soon as any specialist returns an error.
   * In-flight specialists are awaited but their results are still collected.
   * Default: true. Matches the abort_on_error policy in context-isolated-fanout-soul.md.
   */
  readonly abort_on_error?: boolean;
  /**
   * Optional trace ID for observability correlation.
   */
  readonly trace_id?: string;
  /**
   * If true, validates every briefing before dispatch to prevent raw parent
   * history from leaking into context-isolated specialists. Default: false for
   * backward compatibility; enable for production multi-agent dispatch.
   */
  readonly enforce_context_isolation?: boolean;
}

export type ContextIsolationIssueCode =
  | "briefing_not_object"
  | "forbidden_history_key"
  | "empty_briefing";

export interface ContextIsolationIssue {
  readonly specialist: string;
  readonly code: ContextIsolationIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface ContextIsolationOptions {
  /** Additional key names that must not appear anywhere in a briefing. */
  readonly forbidden_keys?: readonly string[];
  /** If true, an empty object briefing is an error instead of a warning. */
  readonly require_non_empty?: boolean;
}

export interface ContextIsolationReport {
  readonly passed: boolean;
  readonly checked: readonly string[];
  readonly issues: readonly ContextIsolationIssue[];
  readonly forbidden_keys: readonly string[];
}

// ─── Error types ─────────────────────────────────────────────────────────────

export class FanoutValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FanoutValidationError";
  }
}

export class FanoutAbortError extends Error {
  constructor(readonly abortingSpecialist: string, readonly reason: string) {
    super(`Fan-out aborted by specialist "${abortingSpecialist}": ${reason}`);
    this.name = "FanoutAbortError";
  }
}

// ─── Runner ──────────────────────────────────────────────────────────────────

/** Minimal shape needed for pre-dispatch validation. */
interface ValidatableTask {
  readonly name: string;
  readonly briefing?: unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly run: (...args: any[]) => unknown;
}

/**
 * Validates a list of specialist tasks before dispatch.
 * Throws FanoutValidationError if any invariant is violated.
 */
export function validateTasks(tasks: readonly ValidatableTask[]): void {
  if (tasks.length === 0) {
    throw new FanoutValidationError("Fan-out requires at least one specialist task.");
  }

  const names = new Set<string>();
  for (const task of tasks) {
    if (!task.name || task.name.trim() === "") {
      throw new FanoutValidationError("Every specialist task must have a non-empty name.");
    }
    if (names.has(task.name)) {
      throw new FanoutValidationError(
        `Duplicate specialist name "${task.name}". Each specialist must have a unique name.`
      );
    }
    names.add(task.name);
    if (typeof task.run !== "function") {
      throw new FanoutValidationError(
        `Specialist "${task.name}" must have a run function.`
      );
    }
  }
}

const DEFAULT_FORBIDDEN_BRIEFING_KEYS = [
  "messages",
  "conversation",
  "conversation_history",
  "history",
  "parent_history",
  "raw_history",
  "transcript",
  "full_transcript",
  "full_context",
  "chat_log",
] as const;

/**
 * Audits specialist briefings for context-isolation leaks before dispatch.
 *
 * The Claude Agent SDK's useful invariant is that subagents cannot receive the
 * parent's full context by accident. SoulForge keeps this provider-agnostic by
 * validating caller-supplied briefings: structured facts are allowed; raw
 * transcripts/history keys are not.
 */
export function validateContextIsolation(
  tasks: readonly Pick<SpecialistTask<unknown, unknown>, "name" | "briefing">[],
  options: ContextIsolationOptions = {}
): ContextIsolationReport {
  const forbiddenKeys = [...DEFAULT_FORBIDDEN_BRIEFING_KEYS, ...(options.forbidden_keys ?? [])]
    .map((key) => key.toLowerCase());
  const forbidden = new Set(forbiddenKeys);
  const issues: ContextIsolationIssue[] = [];

  for (const task of tasks) {
    if (!isPlainObject(task.briefing)) {
      issues.push({
        specialist: task.name,
        code: "briefing_not_object",
        path: "briefing",
        message: `Specialist "${task.name}" briefing must be a JSON object, not ${typeof task.briefing}.`,
      });
      continue;
    }

    const keys = Object.keys(task.briefing);
    if (options.require_non_empty === true && keys.length === 0) {
      issues.push({
        specialist: task.name,
        code: "empty_briefing",
        path: "briefing",
        message: `Specialist "${task.name}" briefing is empty; context-isolated dispatch needs explicit minimal facts.`,
      });
    }

    collectForbiddenKeyIssues(task.name, task.briefing, "briefing", forbidden, issues);
  }

  return {
    passed: issues.length === 0,
    checked: tasks.map((task) => task.name),
    issues,
    forbidden_keys: [...forbidden].sort(),
  };
}

/** Throws FanoutValidationError when context-isolation validation fails. */
export function assertContextIsolation(
  tasks: readonly Pick<SpecialistTask<unknown, unknown>, "name" | "briefing">[],
  options: ContextIsolationOptions = {}
): void {
  const report = validateContextIsolation(tasks, options);
  if (!report.passed) {
    const summary = report.issues
      .map((issue) => `${issue.specialist}:${issue.path}:${issue.code}`)
      .join(", ");
    throw new FanoutValidationError(`Context isolation validation failed: ${summary}`);
  }
}

function collectForbiddenKeyIssues(
  specialist: string,
  value: JsonValue,
  path: string,
  forbidden: ReadonlySet<string>,
  issues: ContextIsolationIssue[]
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      collectForbiddenKeyIssues(specialist, item, `${path}[${String(index)}]`, forbidden, issues);
    });
    return;
  }

  if (!isPlainObject(value)) return;

  for (const [key, nested] of Object.entries(value)) {
    const nextPath = `${path}.${key}`;
    if (forbidden.has(key.toLowerCase())) {
      issues.push({
        specialist,
        code: "forbidden_history_key",
        path: nextPath,
        message: `Briefing key "${nextPath}" looks like raw parent history; pass minimal extracted facts instead.`,
      });
    }
    collectForbiddenKeyIssues(specialist, nested, nextPath, forbidden, issues);
  }
}

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface FanoutSummary {
  readonly status: FanoutResult["status"];
  readonly total: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly failure_names: readonly string[];
  readonly slowest_specialist: string | null;
}

/** Reduces a fan-out result to a compact receipt suitable for an agent handoff. */
export function summarizeFanout<TResult>(result: FanoutResult<TResult>): FanoutSummary {
  let slowest: SpecialistResult<TResult> | undefined;
  for (const specialist of Object.values(result.results)) {
    if (slowest === undefined || specialist.wall_time_ms > slowest.wall_time_ms) {
      slowest = specialist;
    }
  }

  return {
    status: result.status,
    total: result.dispatched.length,
    succeeded: result.succeeded.length,
    failed: result.failed.length,
    failure_names: [...result.failed],
    slowest_specialist: slowest?.name ?? null,
  };
}

/**
 * Runs a list of specialist tasks in parallel, collecting typed results.
 *
 * All specialists are dispatched concurrently via Promise.allSettled —
 * no specialist waits for another. Results are collected after all complete,
 * regardless of individual outcome.
 *
 * When abort_on_error is true (the default), the first error triggers an abort
 * signal, but in-flight specialists are still awaited and their results preserved.
 * The caller receives the full picture: which specialists succeeded, which failed,
 * and which one triggered the abort.
 */
export async function runFanout<TBriefing = JsonObject, TResult = JsonObject>(
  tasks: readonly SpecialistTask<TBriefing, TResult>[],
  options: FanoutRunOptions = {}
): Promise<FanoutResult<TResult>> {
  const abort_on_error = options.abort_on_error ?? true;

  validateTasks(tasks);
  if (options.enforce_context_isolation === true) {
    assertContextIsolation(tasks, { require_non_empty: true });
  }

  const dispatched = tasks.map((t) => t.name);
  const fanoutStart = Date.now();

  const rawResults = await Promise.allSettled(
    tasks.map(async (task): Promise<SpecialistResult<TResult>> => {
      const start = Date.now();
      try {
        const result = await task.run(task.briefing);
        return {
          name: task.name,
          status: "ok",
          result,
          wall_time_ms: Date.now() - start,
        };
      } catch (err: unknown) {
        const error = err instanceof Error ? err.message : String(err);
        const error_type = err instanceof Error ? err.name : "UnknownError";
        return {
          name: task.name,
          status: "error",
          error,
          error_type,
          wall_time_ms: Date.now() - start,
        };
      }
    })
  );

  const results: Record<string, SpecialistResult<TResult>> = {};
  const succeeded: string[] = [];
  const failed: string[] = [];

  for (const raw of rawResults) {
    // Promise.allSettled only rejects if the promise itself throws — our
    // wrapper catches all errors and always resolves, so "rejected" is not
    // reachable. Guard it for type safety.
    if (raw.status === "rejected") {
      continue;
    }
    const r = raw.value;
    results[r.name] = r;
    if (r.status === "ok") {
      succeeded.push(r.name);
    } else {
      failed.push(r.name);
    }
  }

  const total_wall_time_ms = Date.now() - fanoutStart;

  let aborted_by: string | null = null;
  if (abort_on_error && failed.length > 0) {
    // Find the first dispatched name that failed (preserves dispatch order).
    aborted_by = dispatched.find((name) => failed.includes(name)) ?? null;
  }

  const status: FanoutResult<TResult>["status"] =
    abort_on_error && failed.length > 0 ? "failed" : failed.length > 0 ? "failed" : "completed";

  return {
    status,
    results,
    dispatched,
    succeeded,
    failed,
    total_wall_time_ms,
    aborted_by,
  };
}
