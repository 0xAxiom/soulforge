/**
 * tools/provider-context — deterministic real-time context injection for agents.
 *
 * Implements the Provider primitive named in research/2026-05-26-elizaos.md:
 * read-only context suppliers that run before a model call. Providers are not
 * tools (no side effects/capability exposed to the model) and not memory
 * (computed for this turn, not persisted by default).
 */

export type ProviderValue = string | number | boolean | null | readonly string[] | Record<string, unknown>;

export interface ContextProvider<TValue extends ProviderValue = ProviderValue> {
  /** Stable snake_case name used in prompt labels and telemetry. */
  readonly name: string;
  /** Human-readable purpose for operator/debug surfaces. */
  readonly description: string;
  /** Optional cache TTL hint in milliseconds. Provider-context does not cache for callers. */
  readonly ttlMs?: number;
  /** Names values that must already be in the request/context object. */
  readonly requires?: readonly string[];
  /** Compute read-only context for this request. Must not mutate input or perform side effects. */
  readonly resolve: (input: ProviderResolveInput) => TValue | Promise<TValue>;
}

export interface ProviderResolveInput {
  readonly now: Date;
  readonly request: Readonly<Record<string, unknown>>;
  readonly memory?: Readonly<Record<string, unknown>> | undefined;
}

export interface ProviderIssue {
  readonly provider: string;
  readonly code: "missing_requirement" | "empty_name" | "resolve_failed" | "invalid_value";
  readonly message: string;
}

export interface ResolvedProviderContext {
  readonly name: string;
  readonly description: string;
  readonly value: ProviderValue;
  readonly ttlMs?: number;
}

export interface ProviderContextResult {
  readonly ok: boolean;
  readonly context: readonly ResolvedProviderContext[];
  readonly issues: readonly ProviderIssue[];
  /** Stable prompt block ready to prepend before a model call. */
  readonly prompt: string;
}

export interface StaticInstructionBlock {
  /** Stable snake_case identifier used for deterministic ordering. */
  readonly name: string;
  /** Stable instruction text suitable for prompt-cache prefixes. */
  readonly content: string;
}

export interface CompiledInstructionContext {
  /** Full model-facing prompt with static cacheable content before dynamic provider context. */
  readonly prompt: string;
  /** Cacheable prefix assembled only from static blocks. */
  readonly staticPrompt: string;
  /** Dynamic suffix assembled from provider context for this turn. */
  readonly dynamicPrompt: string;
  /** Provider resolution artifact for replay/debug. */
  readonly providerContext: ProviderContextResult;
}

export interface CompileInstructionContextOptions extends BuildProviderContextOptions {
  readonly staticInstructions?: readonly StaticInstructionBlock[];
  readonly staticHeading?: string;
  readonly dynamicHeading?: string;
}

export interface BuildProviderContextOptions {
  readonly providers: readonly ContextProvider[];
  readonly request?: Readonly<Record<string, unknown>>;
  readonly memory?: Readonly<Record<string, unknown>>;
  readonly now?: Date;
  /** Default true. When true, a failed provider marks ok=false but other providers still resolve. */
  readonly failClosed?: boolean;
}

/**
 * Compile stable soul/instruction text before dynamic Provider context.
 *
 * This keeps cacheable identity/policy separate from per-turn runtime facts, mirroring
 * the static-instructions-before-dynamic-instructions pattern from PydanticAI.
 */
export async function compileInstructionContext(
  options: CompileInstructionContextOptions,
): Promise<CompiledInstructionContext> {
  const providerContext = await buildProviderContext(options);
  const staticPrompt = formatStaticInstructions(
    options.staticInstructions ?? [],
    options.staticHeading ?? "Static instructions (stable, cacheable):",
  );
  const dynamicPrompt = formatDynamicInstructions(
    providerContext.prompt,
    options.dynamicHeading ?? "Dynamic instructions (current turn, do not persist):",
  );
  const prompt = [staticPrompt, dynamicPrompt].filter((block) => block.trim().length > 0).join("\n\n");

  return {
    prompt,
    staticPrompt,
    dynamicPrompt,
    providerContext,
  };
}

/** Resolve a provider list into a stable context artifact and prompt block. */
export async function buildProviderContext(
  options: BuildProviderContextOptions,
): Promise<ProviderContextResult> {
  const now = options.now ?? new Date();
  const input: ProviderResolveInput = {
    now,
    request: options.request ?? {},
    memory: options.memory,
  };
  const failClosed = options.failClosed ?? true;
  const context: ResolvedProviderContext[] = [];
  const issues: ProviderIssue[] = [];

  for (const provider of options.providers) {
    if (!/^[a-z][a-z0-9_]*$/.test(provider.name)) {
      issues.push({
        provider: provider.name || "(empty)",
        code: "empty_name",
        message: `Provider name must be stable snake_case; received ${JSON.stringify(provider.name)}`,
      });
      continue;
    }

    for (const key of provider.requires ?? []) {
      if (!(key in input.request) && !(key in (input.memory ?? {}))) {
        issues.push({
          provider: provider.name,
          code: "missing_requirement",
          message: `Provider ${provider.name} requires '${key}' in request or memory`,
        });
      }
    }
    if (issues.some((issue) => issue.provider === provider.name && issue.code === "missing_requirement")) {
      continue;
    }

    try {
      const value = await provider.resolve(input);
      if (!isProviderValue(value)) {
        issues.push({
          provider: provider.name,
          code: "invalid_value",
          message: `Provider ${provider.name} returned a non-serializable value`,
        });
        continue;
      }
      context.push({
        name: provider.name,
        description: provider.description,
        value,
        ...(provider.ttlMs !== undefined ? { ttlMs: provider.ttlMs } : {}),
      });
    } catch (err) {
      issues.push({
        provider: provider.name,
        code: "resolve_failed",
        message: `Provider ${provider.name} failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  return {
    ok: failClosed ? issues.length === 0 : true,
    context,
    issues,
    prompt: formatProviderContext(context, issues),
  };
}

/** Format resolved provider context for system-prompt injection. */
export function formatProviderContext(
  context: readonly ResolvedProviderContext[],
  issues: readonly ProviderIssue[] = [],
): string {
  const lines: string[] = ["Provider context (read-only, current turn):"];
  if (context.length === 0) lines.push("  (none)");

  for (const item of [...context].sort((a, b) => a.name.localeCompare(b.name))) {
    lines.push(`- ${item.name}: ${serializeProviderValue(item.value)}`);
    if (item.description) lines.push(`  purpose: ${item.description}`);
    if (item.ttlMs !== undefined) lines.push(`  ttl_ms: ${String(item.ttlMs)}`);
  }

  if (issues.length > 0) {
    lines.push("Provider issues:");
    for (const issue of issues) lines.push(`- ${issue.provider}/${issue.code}: ${issue.message}`);
  }

  return lines.join("\n");
}

export function currentTimeProvider(name = "current_time"): ContextProvider<string> {
  return {
    name,
    description: "ISO-8601 timestamp for the current turn",
    ttlMs: 1000,
    resolve: ({ now }) => now.toISOString(),
  };
}

export function requestFieldProvider<TValue extends ProviderValue>(
  name: string,
  requestKey: string,
  description = `Request field '${requestKey}'`,
): ContextProvider<TValue> {
  return {
    name,
    description,
    requires: [requestKey],
    resolve: ({ request }) => request[requestKey] as TValue,
  };
}

export function formatStaticInstructions(
  instructions: readonly StaticInstructionBlock[],
  heading = "Static instructions (stable, cacheable):",
): string {
  const lines = [heading];
  const sorted = [...instructions]
    .filter((item) => item.name.trim().length > 0 && item.content.trim().length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));

  if (sorted.length === 0) lines.push("  (none)");
  for (const item of sorted) {
    lines.push(`- ${item.name}:`);
    lines.push(indentBlock(item.content.trim(), "  "));
  }
  return lines.join("\n");
}

export function formatDynamicInstructions(providerPrompt: string, heading = "Dynamic instructions (current turn, do not persist):"): string {
  return [heading, indentBlock(providerPrompt.trim(), "  ")].join("\n");
}

function indentBlock(value: string, prefix: string): string {
  return value
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

function isProviderValue(value: unknown): value is ProviderValue {
  if (value === null) return true;
  if (["string", "number", "boolean"].includes(typeof value)) return true;
  if (Array.isArray(value)) return value.every((v) => typeof v === "string");
  if (typeof value === "object") {
    try {
      JSON.stringify(value);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function serializeProviderValue(value: ProviderValue): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}
