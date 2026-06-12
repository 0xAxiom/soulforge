/**
 * endpoint-tool
 *
 * SuperComponent pattern for SoulForge: wraps a deployed HTTP endpoint as a
 * callable typed tool. The outer agent sees one typed input/output contract;
 * the inner endpoint's complexity is hidden.
 *
 * Informed by Haystack's SuperComponent research (research/2026-05-28-haystack.md):
 * "a soulforge endpoint can be declared as a tool another agent calls. The outer
 * agent sees one typed input/output contract; the inner endpoint's complexity
 * is hidden."
 *
 * No API keys required. Pure fetch + zod validation.
 */

import { z } from "zod";

// ─── Types ─────────────────────────────────────────────────────────────────────

export type EndpointMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type EndpointErrorType =
  | "validation_input"
  | "validation_output"
  | "network"
  | "timeout"
  | "http_error"
  | "parse";

export interface EndpointToolObsEvent {
  readonly tool_name: string;
  readonly url: string;
  readonly method: EndpointMethod;
  readonly latency_ms: number;
  readonly status_code: number | null;
  readonly ok: boolean;
  readonly error_type: EndpointErrorType | null;
  readonly timestamp: string;
}

export type EndpointToolResult<T = unknown> =
  | {
      readonly ok: true;
      readonly output: T;
      readonly latency_ms: number;
      readonly status_code: number;
      readonly obs: EndpointToolObsEvent;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly error_type: EndpointErrorType;
      readonly latency_ms: number;
      readonly status_code: number | null;
      readonly obs: EndpointToolObsEvent;
    };

/** Definition for an endpoint-backed tool */
export interface EndpointToolDef<
  TIn extends z.ZodTypeAny,
  TOut extends z.ZodTypeAny,
> {
  /** Human-readable name used in observability events */
  readonly name: string;
  /** Description shown to agents selecting tools */
  readonly description: string;
  /** Absolute URL of the endpoint */
  readonly url: string;
  /** HTTP method. Defaults to POST */
  readonly method?: EndpointMethod;
  /** Zod schema for validating inputs before sending */
  readonly inputSchema: TIn;
  /** Zod schema for validating the response body. Optional — skips validation if omitted */
  readonly outputSchema?: TOut;
  /** Extra request headers (e.g. Authorization, x-api-key) */
  readonly headers?: Readonly<Record<string, string>>;
  /** Request timeout in ms. Default: 10_000 */
  readonly timeoutMs?: number;
  /**
   * Optional fetch implementation for testing. Defaults to globalThis.fetch.
   * Signature matches the standard Fetch API.
   */
  readonly fetchImpl?: typeof fetch;
}

/** A callable tool produced by buildEndpointTool */
export interface CallableEndpointTool<
  TIn extends z.ZodTypeAny,
  TOut extends z.ZodTypeAny,
> {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: TIn;
  readonly outputSchema: TOut | undefined;
  /** Validate input and call the endpoint */
  call(input: z.input<TIn>): Promise<EndpointToolResult<z.output<TOut>>>;
}

// ─── Builder ───────────────────────────────────────────────────────────────────

/**
 * Wraps an HTTP endpoint as a typed callable tool.
 *
 * @example
 * ```ts
 * const summarizer = buildEndpointTool({
 *   name: "summarizer",
 *   description: "Summarize a block of text via the /summarize endpoint",
 *   url: "https://my-soulforge-deploy.vercel.app/api/summarize",
 *   inputSchema: z.object({ text: z.string(), max_words: z.number().optional() }),
 *   outputSchema: z.object({ summary: z.string(), word_count: z.number() }),
 * });
 *
 * const result = await summarizer.call({ text: "..." });
 * if (result.ok) console.log(result.output.summary);
 * ```
 */
export function buildEndpointTool<
  TIn extends z.ZodTypeAny,
  TOut extends z.ZodTypeAny,
>(def: EndpointToolDef<TIn, TOut>): CallableEndpointTool<TIn, TOut> {
  const method: EndpointMethod = def.method ?? "POST";
  const timeoutMs = def.timeoutMs ?? 10_000;
  const fetchFn = def.fetchImpl ?? globalThis.fetch;

  async function call(
    raw: z.input<TIn>
  ): Promise<EndpointToolResult<z.output<TOut>>> {
    const start = Date.now();

    // ── 1. Validate input ──────────────────────────────────────────────────────
    const parsed = def.inputSchema.safeParse(raw);
    if (!parsed.success) {
      const latency_ms = Date.now() - start;
      const obs = makeObs(def.name, def.url, method, latency_ms, null, false, "validation_input");
      return {
        ok: false,
        error: `Input validation failed: ${parsed.error.message}`,
        error_type: "validation_input",
        latency_ms,
        status_code: null,
        obs,
      };
    }

    // ── 2. Build request ───────────────────────────────────────────────────────
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    let status_code: number | null = null;

    try {
      const url =
        method === "GET"
          ? appendQueryParams(def.url, parsed.data as Record<string, unknown>)
          : def.url;

      const requestInit: RequestInit = {
        method,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...def.headers,
        },
        signal: controller.signal,
      };
      if (method !== "GET") {
        requestInit.body = JSON.stringify(parsed.data);
      }

      response = await fetchFn(url, requestInit);
      status_code = response.status;
    } catch (err) {
      clearTimeout(timer);
      const latency_ms = Date.now() - start;
      const isTimeout =
        err instanceof Error && err.name === "AbortError";
      const error_type: EndpointErrorType = isTimeout ? "timeout" : "network";
      const obs = makeObs(def.name, def.url, method, latency_ms, null, false, error_type);
      return {
        ok: false,
        error: isTimeout
          ? `Request timed out after ${timeoutMs}ms`
          : `Network error: ${err instanceof Error ? err.message : String(err)}`,
        error_type,
        latency_ms,
        status_code: null,
        obs,
      };
    } finally {
      clearTimeout(timer);
    }

    // ── 3. Check HTTP status ───────────────────────────────────────────────────
    if (!response.ok) {
      const latency_ms = Date.now() - start;
      let body = "";
      try {
        body = await response.text();
      } catch {
        /* ignore */
      }
      const obs = makeObs(def.name, def.url, method, latency_ms, status_code, false, "http_error");
      return {
        ok: false,
        error: `HTTP ${status_code}: ${body.slice(0, 200)}`,
        error_type: "http_error",
        latency_ms,
        status_code,
        obs,
      };
    }

    // ── 4. Parse JSON body ─────────────────────────────────────────────────────
    let json: unknown;
    try {
      json = await response.json();
    } catch (err) {
      const latency_ms = Date.now() - start;
      const obs = makeObs(def.name, def.url, method, latency_ms, status_code, false, "parse");
      return {
        ok: false,
        error: `Failed to parse response JSON: ${err instanceof Error ? err.message : String(err)}`,
        error_type: "parse",
        latency_ms,
        status_code,
        obs,
      };
    }

    // ── 5. Validate output (optional) ─────────────────────────────────────────
    if (def.outputSchema !== undefined) {
      const outParsed = def.outputSchema.safeParse(json);
      if (!outParsed.success) {
        const latency_ms = Date.now() - start;
        const obs = makeObs(def.name, def.url, method, latency_ms, status_code, false, "validation_output");
        return {
          ok: false,
          error: `Output validation failed: ${outParsed.error.message}`,
          error_type: "validation_output",
          latency_ms,
          status_code,
          obs,
        };
      }
      const latency_ms = Date.now() - start;
      const obs = makeObs(def.name, def.url, method, latency_ms, status_code, true, null);
      return {
        ok: true,
        output: outParsed.data as z.output<TOut>,
        latency_ms,
        status_code,
        obs,
      };
    }

    // No output schema — return raw JSON
    const latency_ms = Date.now() - start;
    const obs = makeObs(def.name, def.url, method, latency_ms, status_code, true, null);
    return {
      ok: true,
      output: json as z.output<TOut>,
      latency_ms,
      status_code,
      obs,
    };
  }

  return {
    name: def.name,
    description: def.description,
    inputSchema: def.inputSchema,
    outputSchema: def.outputSchema,
    call,
  };
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

function makeObs(
  tool_name: string,
  url: string,
  method: EndpointMethod,
  latency_ms: number,
  status_code: number | null,
  ok: boolean,
  error_type: EndpointErrorType | null
): EndpointToolObsEvent {
  return {
    tool_name,
    url,
    method,
    latency_ms,
    status_code,
    ok,
    error_type,
    timestamp: new Date().toISOString(),
  };
}

function appendQueryParams(
  url: string,
  params: Record<string, unknown>
): string {
  const u = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      u.searchParams.set(key, String(value));
    }
  }
  return u.toString();
}
