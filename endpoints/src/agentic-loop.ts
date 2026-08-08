import { createHash } from "node:crypto";

export type AgenticLoopStatus = "completed" | "max_iterations" | "handler_error" | "tool_error" | "invalid_response";

export interface AgenticToolCall {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
}

export interface AgenticToolResult {
  readonly call_id: string;
  readonly name: string;
  readonly ok: boolean;
  readonly output_summary: string;
  readonly error?: string;
}

export interface AgenticLoopFinalResponse {
  readonly final: true;
  readonly output: unknown;
}

export interface AgenticLoopToolResponse {
  readonly final?: false;
  readonly tool_calls: readonly AgenticToolCall[];
}

export type AgenticLoopResponse = AgenticLoopFinalResponse | AgenticLoopToolResponse;

export interface AgenticLoopContext {
  readonly request: unknown;
  readonly iteration: number;
  readonly tool_results: readonly AgenticToolResult[];
}

export type AgenticLoopHandler = (context: AgenticLoopContext) => AgenticLoopResponse | Promise<AgenticLoopResponse>;
export type AgenticToolExecutor = (call: AgenticToolCall) => AgenticToolResult | Promise<AgenticToolResult>;

export interface AgenticLoopOptions {
  readonly maxIterations?: number;
  readonly traceId?: string;
  readonly now?: () => Date;
}

export interface AgenticLoopReceipt {
  readonly ok: boolean;
  readonly status: AgenticLoopStatus;
  readonly trace_id: string;
  readonly iterations: number;
  readonly tool_call_count: number;
  readonly tool_result_count: number;
  readonly started_at: string;
  readonly completed_at: string;
  readonly request_hash: string;
  readonly final_output_hash?: string;
  readonly message?: string;
}

export interface AgenticLoopResult {
  readonly ok: boolean;
  readonly status: AgenticLoopStatus;
  readonly output?: unknown;
  readonly tool_results: readonly AgenticToolResult[];
  readonly receipt: AgenticLoopReceipt;
}

function sha256Json(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validToolCall(value: unknown): value is AgenticToolCall {
  return isObject(value)
    && typeof value.id === "string"
    && value.id.trim().length > 0
    && typeof value.name === "string"
    && value.name.trim().length > 0
    && "input" in value;
}

function validToolResult(value: unknown, call: AgenticToolCall): value is AgenticToolResult {
  return isObject(value)
    && value.call_id === call.id
    && value.name === call.name
    && typeof value.ok === "boolean"
    && typeof value.output_summary === "string"
    && value.output_summary.trim().length > 0
    && (value.error === undefined || typeof value.error === "string");
}

function validLoopResponse(value: unknown): value is AgenticLoopResponse {
  if (!isObject(value)) return false;
  if (value.final === true) return "output" in value;
  return Array.isArray(value.tool_calls) && value.tool_calls.every(validToolCall);
}

function receipt(input: {
  readonly ok: boolean;
  readonly status: AgenticLoopStatus;
  readonly traceId: string;
  readonly iterations: number;
  readonly toolResults: readonly AgenticToolResult[];
  readonly startedAt: string;
  readonly completedAt: string;
  readonly requestHash: string;
  readonly output?: unknown;
  readonly message?: string;
}): AgenticLoopReceipt {
  return {
    ok: input.ok,
    status: input.status,
    trace_id: input.traceId,
    iterations: input.iterations,
    tool_call_count: input.toolResults.length,
    tool_result_count: input.toolResults.length,
    started_at: input.startedAt,
    completed_at: input.completedAt,
    request_hash: input.requestHash,
    ...(input.output === undefined ? {} : { final_output_hash: sha256Json(input.output) }),
    ...(input.message === undefined ? {} : { message: input.message }),
  };
}

/**
 * Run a request -> tool calls -> resume loop at the endpoint boundary.
 *
 * The loop is intentionally small and provider-agnostic: callers supply the
 * model/agent handler and the tool executor. SoulForge owns the guardrail:
 * no tool executes until the handler returns valid structured tool calls, every
 * tool result is checked against the call it claims to answer, and max-iteration
 * exhaustion returns a replayable receipt instead of spinning forever.
 */
export async function runAgenticEndpointLoop(
  request: unknown,
  handler: AgenticLoopHandler,
  executeTool: AgenticToolExecutor,
  options: AgenticLoopOptions = {}
): Promise<AgenticLoopResult> {
  const maxIterations = options.maxIterations ?? 5;
  const now = options.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const traceId = options.traceId ?? `agentic-loop:${sha256Json({ request, startedAt }).slice(0, 16)}`;
  const requestHash = sha256Json(request);
  const toolResults: AgenticToolResult[] = [];

  if (!Number.isInteger(maxIterations) || maxIterations < 1) {
    const completedAt = now().toISOString();
    return {
      ok: false,
      status: "invalid_response",
      tool_results: toolResults,
      receipt: receipt({ ok: false, status: "invalid_response", traceId, iterations: 0, toolResults, startedAt, completedAt, requestHash, message: "maxIterations must be a positive integer" }),
    };
  }

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    let response: AgenticLoopResponse;
    try {
      const raw = await handler({ request, iteration, tool_results: [...toolResults] });
      if (!validLoopResponse(raw)) {
        const completedAt = now().toISOString();
        return {
          ok: false,
          status: "invalid_response",
          tool_results: toolResults,
          receipt: receipt({ ok: false, status: "invalid_response", traceId, iterations: iteration + 1, toolResults, startedAt, completedAt, requestHash, message: "handler returned neither final output nor valid tool calls" }),
        };
      }
      response = raw;
    } catch (error) {
      const completedAt = now().toISOString();
      const message = error instanceof Error ? error.message : "handler failed";
      return {
        ok: false,
        status: "handler_error",
        tool_results: toolResults,
        receipt: receipt({ ok: false, status: "handler_error", traceId, iterations: iteration + 1, toolResults, startedAt, completedAt, requestHash, message }),
      };
    }

    if (response.final) {
      const completedAt = now().toISOString();
      return {
        ok: true,
        status: "completed",
        output: response.output,
        tool_results: toolResults,
        receipt: receipt({ ok: true, status: "completed", traceId, iterations: iteration + 1, toolResults, startedAt, completedAt, requestHash, output: response.output }),
      };
    }

    if (response.tool_calls.length === 0) {
      const completedAt = now().toISOString();
      return {
        ok: false,
        status: "invalid_response",
        tool_results: toolResults,
        receipt: receipt({ ok: false, status: "invalid_response", traceId, iterations: iteration + 1, toolResults, startedAt, completedAt, requestHash, message: "tool response contained no calls to execute" }),
      };
    }

    for (const call of response.tool_calls) {
      try {
        const result = await executeTool(call);
        if (!validToolResult(result, call)) {
          const completedAt = now().toISOString();
          return {
            ok: false,
            status: "tool_error",
            tool_results: toolResults,
            receipt: receipt({ ok: false, status: "tool_error", traceId, iterations: iteration + 1, toolResults, startedAt, completedAt, requestHash, message: `tool result did not match call ${call.id}` }),
          };
        }
        toolResults.push(result);
      } catch (error) {
        const completedAt = now().toISOString();
        const message = error instanceof Error ? error.message : "tool executor failed";
        return {
          ok: false,
          status: "tool_error",
          tool_results: toolResults,
          receipt: receipt({ ok: false, status: "tool_error", traceId, iterations: iteration + 1, toolResults, startedAt, completedAt, requestHash, message }),
        };
      }
    }
  }

  const completedAt = now().toISOString();
  return {
    ok: false,
    status: "max_iterations",
    tool_results: toolResults,
    receipt: receipt({ ok: false, status: "max_iterations", traceId, iterations: maxIterations, toolResults, startedAt, completedAt, requestHash, message: "agentic endpoint loop exhausted its iteration budget" }),
  };
}
