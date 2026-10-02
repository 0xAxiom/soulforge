import type { JsonObject } from "../../../observability/src/types.js";

// ─── Config ───────────────────────────────────────────────────────────────────

/**
 * Configuration for an ExecutionFilter instance.
 * All fields are optional — configure only the checks you need.
 */
export interface FilterConfig {
  /** Maximum cumulative cost (USD) across all tool calls in a session. */
  readonly spendingCapUsd?: number | undefined;
  /** Allowed domains for tools that accept a URL input. */
  readonly domainAllowlist?: readonly string[] | undefined;
  /** Regex pattern strings to detect PII (email, phone, SSN, etc.). */
  readonly piiPatterns?: readonly string[] | undefined;
  /**
   * Tools that are NOT authorized to receive PII in their inputs.
   * If PII is detected in a non-authorized tool's input, the call is blocked.
   */
  readonly piiUnauthorizedTools?: readonly string[] | undefined;
  /** Per-tool call limits for the session. key = tool name, value = max calls. */
  readonly maxCallsPerTool?: Readonly<Record<string, number>> | undefined;
  /**
   * Base live transaction tools that must carry ERC-8021 Builder Code evidence.
   * Matching tool calls are blocked before dispatch unless model-visible inputs
   * name the Base network and include a builder code plus data suffix binding.
   * Post-call receipts are marked schema-invalid unless they include a tx hash
   * and an explicit suffix-verification result.
   */
  readonly baseLiveTransactionPolicy?: BaseLiveTransactionPolicy | undefined;
}

export interface BaseLiveTransactionPolicy {
  readonly toolNames: readonly string[];
  readonly network?: string | undefined;
}

// ─── Session state ────────────────────────────────────────────────────────────

export interface RateLimitState {
  callCountPerTool: Record<string, number>;
  totalCostUsd: number;
}

// ─── Call context ─────────────────────────────────────────────────────────────

export interface FilterCallContext {
  readonly sessionId?: string | undefined;
  readonly turnId?: string | undefined;
  readonly callerSoul?: string | undefined;
}

// ─── before_tool_call ─────────────────────────────────────────────────────────

export interface BeforeToolCallInput {
  readonly traceId: string;
  readonly soulVersion?: string | undefined;
  readonly toolName: string;
  readonly toolInputs: JsonObject;
  /** Estimated cost of this call in USD (for spending cap checks). */
  readonly estimatedCostUsd?: number | undefined;
  readonly callContext?: FilterCallContext | undefined;
}

export type FilterBeforeResult =
  | { readonly ok: true; readonly blocked: false; readonly checksRun: string[] }
  | {
      readonly ok: false;
      readonly blocked: true;
      readonly reasonCategory: string;
      readonly checksRun: string[];
    };

// ─── after_tool_call ──────────────────────────────────────────────────────────

export interface AfterToolCallInput {
  readonly traceId: string;
  readonly soulVersion?: string | undefined;
  readonly toolName: string;
  readonly toolInputs: JsonObject;
  readonly toolOutput: unknown;
  readonly durationMs: number;
  readonly costUsd?: number | undefined;
  readonly error?: string | null | undefined;
  readonly callContext?: FilterCallContext | undefined;
}

export interface FilterAfterResult {
  readonly ok: true;
  readonly piiDetected: boolean;
  readonly schemaValid: boolean | undefined;
  readonly costUsd?: number | undefined;
  readonly durationMs: number;
}

// ─── Eval bridge ──────────────────────────────────────────────────────────────

export type ExecutionEvalTraceEventType = "tool_call" | "tool_result";

/**
 * Minimal eval-facing trace event emitted by the execution filter.
 *
 * The bridge intentionally stores argument keys and result summaries instead of
 * raw tool outputs so eval replay can score tool policy without leaking data.
 */
export interface ExecutionEvalTraceEvent {
  readonly type: ExecutionEvalTraceEventType;
  readonly trace_id: string;
  readonly session_id?: string | undefined;
  readonly turn_id?: string | undefined;
  readonly tool_name: string;
  readonly name: string;
  readonly ok: boolean;
  readonly blocked?: boolean | undefined;
  readonly reason_category?: string | undefined;
  readonly argument_keys?: readonly string[] | undefined;
  readonly duration_ms?: number | undefined;
  readonly cost_usd?: number | undefined;
  readonly pii_detected?: boolean | undefined;
  readonly schema_valid?: boolean | undefined;
  readonly result_kind?: string | undefined;
  readonly result_summary?: string | undefined;
}

// ─── Internal event (emitted to obs sink) ────────────────────────────────────

export interface FilterEvent {
  readonly trace_id: string;
  readonly session_id?: string | undefined;
  readonly turn_id?: string | undefined;
  readonly kind: "filter";
  readonly name: "before_tool_call" | "after_tool_call";
  readonly ok: boolean;
  readonly at: string;
  readonly duration_ms?: number | undefined;
  readonly cost_usd?: number | undefined;
  readonly tool?: string | undefined;
  readonly blocked: boolean;
  readonly checks_run: string[];
  readonly reason_category?: string | undefined;
  readonly pii_detected?: boolean | undefined;
  readonly schema_valid?: boolean | undefined;
}
