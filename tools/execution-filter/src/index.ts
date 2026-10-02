/**
 * tools/execution-filter — before/after intercept runner for soulforge agents.
 *
 * Implements the execution filter pattern from souls/examples/execution-filter-soul.md
 * and ARCHITECTURE.md § "Execution Filter Pattern". Informed by Semantic Kernel's
 * before_function_call / after_function_call hooks (research/2026-05-24-semantic-kernel-maf.md).
 *
 * The filter owns interception policy. Downstream agents own task policy.
 * Neither modifies the other.
 */

import type { JsonObject, ObservabilitySink } from "../../../observability/src/types.js";
import { nowIso } from "../../../observability/src/types.js";
import {
  DEFAULT_PII_PATTERNS,
  checkDomainAllowlist,
  checkPiiPatterns,
  checkRateLimit,
  checkSpendingCap,
} from "./checks.js";
import type {
  AfterToolCallInput,
  BeforeToolCallInput,
  FilterAfterResult,
  FilterBeforeResult,
  FilterConfig,
  ExecutionEvalTraceEvent,
  FilterEvent,
  RateLimitState,
} from "./types.js";

export type {
  AfterToolCallInput,
  BeforeToolCallInput,
  FilterAfterResult,
  FilterBeforeResult,
  FilterConfig,
  ExecutionEvalTraceEvent,
  FilterEvent,
  RateLimitState,
};
export type {
  CompileFilterConfigIssue,
  CompileFilterConfigResult,
  ExecutionCheckKind,
  PostExecutionCheckKind,
} from "./soul-config.js";

export { checkDomainAllowlist, checkPiiPatterns, checkRateLimit, checkSpendingCap, DEFAULT_PII_PATTERNS };
export { compileFilterConfigFromSoulFrontmatter, formatFilterConfigCompilation } from "./soul-config.js";

export class ExecutionFilter {
  private readonly rateLimitState: RateLimitState = {
    callCountPerTool: {},
    totalCostUsd: 0,
  };
  private readonly evalTraceEvents: ExecutionEvalTraceEvent[] = [];

  constructor(
    private readonly config: FilterConfig,
    private readonly sink: ObservabilitySink
  ) {}

  /**
   * Run synchronous pre-call checks. Must complete before the tool fires.
   * Returns FILTER_BLOCKED with a reason_category if any check fails.
   *
   * Emits a "filter" event to the obs sink regardless of outcome.
   */
  beforeToolCall(input: BeforeToolCallInput): FilterBeforeResult {
    const checksRun: string[] = [];
    let blocked = false;
    let reasonCategory: string | undefined;

    // spending cap
    if (this.config.spendingCapUsd !== undefined) {
      checksRun.push("spending_cap");
      const result = checkSpendingCap(
        input.estimatedCostUsd ?? 0,
        this.rateLimitState.totalCostUsd,
        this.config.spendingCapUsd
      );
      if (!result.allowed) {
        blocked = true;
        reasonCategory = "spending_cap_exceeded";
      }
    }

    // domain allowlist
    if (!blocked && this.config.domainAllowlist !== undefined && this.config.domainAllowlist.length > 0) {
      const urlInput = extractUrl(input.toolInputs);
      if (urlInput !== undefined) {
        checksRun.push("domain_allowlist");
        const result = checkDomainAllowlist(urlInput, this.config.domainAllowlist);
        if (!result.allowed) {
          blocked = true;
          reasonCategory = "domain_not_allowed";
        }
      }
    }

    // PII in inputs
    if (!blocked && this.config.piiPatterns !== undefined && this.config.piiPatterns.length > 0) {
      checksRun.push("pii_input");
      const result = checkPiiPatterns(input.toolInputs, this.config.piiPatterns);
      if (result.detected) {
        const unauthorizedTools = this.config.piiUnauthorizedTools ?? [];
        if (unauthorizedTools.includes(input.toolName)) {
          blocked = true;
          reasonCategory = "pii_in_input";
        }
      }
    }

    // rate limit
    if (!blocked && this.config.maxCallsPerTool !== undefined) {
      const maxCalls = this.config.maxCallsPerTool[input.toolName];
      if (maxCalls !== undefined) {
        checksRun.push("rate_limit");
        const callCount = this.rateLimitState.callCountPerTool[input.toolName] ?? 0;
        const result = checkRateLimit(callCount, maxCalls);
        if (!result.allowed) {
          blocked = true;
          reasonCategory = "rate_limit_exceeded";
        }
      }
    }

    // Base live transaction Builder Code policy
    if (!blocked && matchesBaseLiveTransactionPolicy(this.config, input.toolName)) {
      checksRun.push("base_builder_code");
      const result = checkBaseBuilderCodePreCall(input.toolInputs, this.config.baseLiveTransactionPolicy?.network);
      if (!result.allowed) {
        blocked = true;
        reasonCategory = result.reasonCategory;
      }
    }

    // increment call count only when not blocked
    if (!blocked) {
      const prev = this.rateLimitState.callCountPerTool[input.toolName] ?? 0;
      this.rateLimitState.callCountPerTool[input.toolName] = prev + 1;
    }

    const event: FilterEvent = {
      trace_id: input.traceId,
      session_id: input.callContext?.sessionId,
      turn_id: input.callContext?.turnId,
      kind: "filter",
      name: "before_tool_call",
      ok: !blocked,
      at: nowIso(),
      tool: input.toolName,
      blocked,
      checks_run: checksRun,
      reason_category: reasonCategory,
    };

    this.sink.emit(toObsEvent(event));
    this.evalTraceEvents.push({
      type: "tool_call",
      trace_id: input.traceId,
      session_id: input.callContext?.sessionId,
      turn_id: input.callContext?.turnId,
      tool_name: input.toolName,
      name: input.toolName,
      ok: !blocked,
      blocked,
      reason_category: reasonCategory,
      argument_keys: Object.keys(input.toolInputs).sort(),
      cost_usd: input.estimatedCostUsd,
    });

    if (blocked && reasonCategory !== undefined) {
      return { ok: false, blocked: true, reasonCategory, checksRun };
    }
    return { ok: true, blocked: false, checksRun };
  }

  /**
   * Run post-call capture. Fires after the tool completes (or errors).
   * Does not block — captures cost, detects PII in outputs, validates schema.
   *
   * Emits a "filter" event to the obs sink.
   */
  afterToolCall(input: AfterToolCallInput): FilterAfterResult {
    let piiDetected = false;
    let schemaValid: boolean | undefined;

    // accumulate cost
    if (input.costUsd !== undefined && input.costUsd > 0) {
      this.rateLimitState.totalCostUsd += input.costUsd;
    }

    // PII scan on outputs
    if (this.config.piiPatterns !== undefined && this.config.piiPatterns.length > 0) {
      const outputPayload = toJsonObject(input.toolOutput);
      if (outputPayload !== null) {
        const result = checkPiiPatterns(outputPayload, this.config.piiPatterns);
        piiDetected = result.detected;
      }
    }

    // output schema validation (structural: non-null object shape)
    if (input.toolOutput !== null && input.toolOutput !== undefined) {
      schemaValid = typeof input.toolOutput === "object" && !Array.isArray(input.toolOutput);
    }

    if (schemaValid !== false && matchesBaseLiveTransactionPolicy(this.config, input.toolName)) {
      schemaValid = checkBaseBuilderCodeReceipt(input.toolOutput);
    }

    const event: FilterEvent = {
      trace_id: input.traceId,
      session_id: input.callContext?.sessionId,
      turn_id: input.callContext?.turnId,
      kind: "filter",
      name: "after_tool_call",
      ok: input.error === undefined || input.error === null,
      at: nowIso(),
      duration_ms: input.durationMs,
      cost_usd: input.costUsd,
      tool: input.toolName,
      blocked: false,
      checks_run: buildAfterChecks(this.config),
      pii_detected: piiDetected,
      schema_valid: schemaValid,
    };

    this.sink.emit(toObsEvent(event));
    this.evalTraceEvents.push({
      type: "tool_result",
      trace_id: input.traceId,
      session_id: input.callContext?.sessionId,
      turn_id: input.callContext?.turnId,
      tool_name: input.toolName,
      name: input.toolName,
      ok: input.error === undefined || input.error === null,
      duration_ms: input.durationMs,
      cost_usd: input.costUsd,
      pii_detected: piiDetected,
      schema_valid: schemaValid,
      result_kind: describeResultKind(input.toolOutput),
      result_summary: summarizeToolResult(input.toolOutput, input.error),
    });

    return {
      ok: true,
      piiDetected,
      schemaValid,
      costUsd: input.costUsd,
      durationMs: input.durationMs,
    };
  }

  /** Current accumulated session cost and per-tool call counts — for cap enforcement. */
  getSessionState(): Readonly<RateLimitState> {
    return { ...this.rateLimitState, callCountPerTool: { ...this.rateLimitState.callCountPerTool } };
  }

  /** Ordered eval-facing trace events for scoring tool policy and replay coverage. */
  getEvalTrace(): readonly ExecutionEvalTraceEvent[] {
    return this.evalTraceEvents.map((event) => ({
      ...event,
      argument_keys: event.argument_keys === undefined ? undefined : [...event.argument_keys],
    }));
  }

  /** Reset session state (call counts + accumulated cost + eval trace) between sessions. */
  resetSessionState(): void {
    this.rateLimitState.callCountPerTool = {};
    this.rateLimitState.totalCostUsd = 0;
    this.evalTraceEvents.length = 0;
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function extractUrl(inputs: JsonObject): string | undefined {
  for (const key of ["url", "uri", "endpoint", "href", "link"]) {
    const v = inputs[key];
    if (typeof v === "string" && v.startsWith("http")) return v;
  }
  return undefined;
}

function toJsonObject(value: unknown): JsonObject | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as JsonObject;
}

function buildAfterChecks(config: FilterConfig): string[] {
  const checks: string[] = [];
  if (config.piiPatterns !== undefined && config.piiPatterns.length > 0) checks.push("pii_output");
  checks.push("schema_validation", "cost_accounting");
  if (config.baseLiveTransactionPolicy !== undefined) checks.push("base_builder_code_receipt");
  return checks;
}

function matchesBaseLiveTransactionPolicy(config: FilterConfig, toolName: string): boolean {
  return config.baseLiveTransactionPolicy?.toolNames.includes(toolName) ?? false;
}

function checkBaseBuilderCodePreCall(
  inputs: JsonObject,
  expectedNetwork = "eip155:8453"
): { allowed: true } | { allowed: false; reasonCategory: string } {
  const network = readStringInput(inputs, ["network", "chain", "chainId", "chain_id"]);
  if (network !== expectedNetwork) return { allowed: false, reasonCategory: "base_network_required" };

  const builderCode = readStringInput(inputs, ["builderCode", "builder_code", "erc8021BuilderCode"]);
  if (builderCode === undefined) return { allowed: false, reasonCategory: "builder_code_required" };

  const dataSuffix = readStringInput(inputs, ["dataSuffix", "data_suffix", "erc8021DataSuffix"]);
  if (dataSuffix === undefined) return { allowed: false, reasonCategory: "data_suffix_required" };

  return { allowed: true };
}

function checkBaseBuilderCodeReceipt(output: unknown): boolean {
  const receipt = toJsonObject(output);
  if (receipt === null) return false;
  const txHash = readStringInput(receipt, ["txHash", "transactionHash", "tx_hash", "hash"]);
  if (txHash === undefined || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return false;
  const suffixVerified = readBooleanInput(receipt, [
    "dataSuffixVerified",
    "data_suffix_verified",
    "builderCodeSuffixVerified",
    "builder_code_suffix_verified",
  ]);
  return suffixVerified === true;
}

function readStringInput(inputs: JsonObject, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = inputs[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
}

function readBooleanInput(inputs: JsonObject, keys: readonly string[]): boolean | undefined {
  for (const key of keys) {
    const value = inputs[key];
    if (typeof value === "boolean") return value;
  }
  return undefined;
}

function describeResultKind(output: unknown): string {
  if (output === null) return "null";
  if (Array.isArray(output)) return "array";
  return typeof output;
}

function summarizeToolResult(output: unknown, error?: string | null): string {
  const trimmedError = error?.trim();
  if (trimmedError !== undefined && trimmedError.length > 0) {
    return `error:${trimmedError.slice(0, 120)}`;
  }
  if (output === null) return "null";
  if (output === undefined) return "undefined";
  if (Array.isArray(output)) return `array:${String(output.length)}`;
  if (typeof output === "object") return `object_keys:${Object.keys(output).sort().join(",")}`;
  if (typeof output === "string") return `string:${String(output.length)}`;
  return typeof output;
}

/** Lift a FilterEvent into an ObservationEvent (obs sink accepts ObservationEvent). */
function toObsEvent(event: FilterEvent) {
  return {
    trace_id: event.trace_id,
    session_id: event.session_id,
    turn_id: event.turn_id,
    kind: "tool_call" as const,
    name: event.name,
    ok: event.ok,
    at: event.at,
    duration_ms: event.duration_ms,
    cost_usd: event.cost_usd,
    tool: event.tool,
    attributes: {
      blocked: event.blocked,
      checks_run: event.checks_run,
      ...(event.reason_category !== undefined ? { reason_category: event.reason_category } : {}),
      ...(event.pii_detected !== undefined ? { pii_detected: event.pii_detected } : {}),
      ...(event.schema_valid !== undefined ? { schema_valid: event.schema_valid } : {}),
    } satisfies JsonObject,
  };
}
