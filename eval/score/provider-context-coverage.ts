export type ProviderContextCoverageIssueCode =
  | "missing_provider_context"
  | "missing_field"
  | "invalid_value"
  | "missing_expected_provider"
  | "unexpected_issue"
  | "missing_prompt_block"
  | "dynamic_persisted"
  | "ordering_violation";

export interface ProviderContextCoverageIssue {
  readonly code: ProviderContextCoverageIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface ProviderContextCoverageOptions {
  /** Provider names that must be present in providerContext.context. */
  readonly expectedProviderNames?: readonly string[];
  /** Provider names that are allowed to have structured issues. Defaults to none. */
  readonly allowedIssueProviders?: readonly string[];
  /** Require providerContext.ok === true. Defaults to true. */
  readonly requireOk?: boolean;
  /** Require formatted prompts to include static/dynamic separation labels. Defaults to true. */
  readonly requirePromptBoundary?: boolean;
  /** Phrases that must not appear in the static prompt because they are current-turn facts. */
  readonly forbiddenStaticSubstrings?: readonly string[];
}

export interface ProviderContextCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly issues: readonly ProviderContextCoverageIssue[];
  readonly coveredProviders: readonly string[];
  readonly missingProviders: readonly string[];
}

const REQUIRED_CONTEXT_FIELDS = ["name", "description", "value"] as const;
const ISSUE_FIELDS = ["provider", "code", "message"] as const;
const PROVIDER_ISSUE_CODES = new Set(["missing_requirement", "empty_name", "resolve_failed", "invalid_value"]);

/** Score a ProviderContextResult or CompiledInstructionContext for replay-safe provider injection. */
export function scoreProviderContextCoverage(
  artifact: unknown,
  options: ProviderContextCoverageOptions = {},
): ProviderContextCoverageReport {
  const issues: ProviderContextCoverageIssue[] = [];
  const expectedProviderNames = normalizeNames(options.expectedProviderNames ?? []);
  const allowedIssueProviders = new Set(normalizeNames(options.allowedIssueProviders ?? []));
  const requireOk = options.requireOk ?? true;
  const requirePromptBoundary = options.requirePromptBoundary ?? true;

  const root = asRecord(artifact);
  if (!root) {
    return {
      passed: false,
      score: 0,
      issues: [{ code: "missing_provider_context", path: "$", message: "provider context artifact must be an object" }],
      coveredProviders: [],
      missingProviders: expectedProviderNames,
    };
  }

  const providerContext = asRecord(root.providerContext) ?? root;
  validateBoolean(providerContext, "ok", issues, "providerContext");
  if (requireOk && providerContext.ok !== true) {
    issues.push({ code: "invalid_value", path: "providerContext.ok", message: "provider context must resolve ok=true" });
  }

  if (!Array.isArray(providerContext.context)) {
    issues.push({ code: "missing_field", path: "providerContext.context", message: "context must be an array of resolved providers" });
  }
  if (!Array.isArray(providerContext.issues)) {
    issues.push({ code: "missing_field", path: "providerContext.issues", message: "issues must be an array" });
  }
  validateString(providerContext, "prompt", issues, "providerContext");

  const context = Array.isArray(providerContext.context) ? providerContext.context : [];
  const coveredProviders: string[] = [];
  context.forEach((item, index) => {
    const path = `providerContext.context[${String(index)}]`;
    const provider = asRecord(item);
    if (!provider) {
      issues.push({ code: "invalid_value", path, message: "resolved provider must be an object" });
      return;
    }
    for (const field of REQUIRED_CONTEXT_FIELDS) {
      if (provider[field] === undefined || provider[field] === null) {
        issues.push({ code: "missing_field", path: `${path}.${field}`, message: `missing required provider field: ${field}` });
      }
    }
    validateProviderName(provider, "name", issues, path);
    validateString(provider, "description", issues, path);
    if (provider.ttlMs !== undefined && (typeof provider.ttlMs !== "number" || !Number.isFinite(provider.ttlMs) || provider.ttlMs < 0)) {
      issues.push({ code: "invalid_value", path: `${path}.ttlMs`, message: "ttlMs must be a non-negative finite number" });
    }
    if (!isJsonSerializableProviderValue(provider.value)) {
      issues.push({ code: "invalid_value", path: `${path}.value`, message: "provider value must be JSON-serializable current-turn context" });
    }
    if (typeof provider.name === "string" && provider.name.length > 0) coveredProviders.push(provider.name);
  });

  const providerIssues = Array.isArray(providerContext.issues) ? providerContext.issues : [];
  providerIssues.forEach((item, index) => {
    const path = `providerContext.issues[${String(index)}]`;
    const issue = asRecord(item);
    if (!issue) {
      issues.push({ code: "invalid_value", path, message: "provider issue must be an object" });
      return;
    }
    for (const field of ISSUE_FIELDS) {
      if (issue[field] === undefined || issue[field] === null) {
        issues.push({ code: "missing_field", path: `${path}.${field}`, message: `missing provider issue field: ${field}` });
      }
    }
    validateString(issue, "provider", issues, path);
    validateString(issue, "message", issues, path);
    if (typeof issue.code !== "string" || !PROVIDER_ISSUE_CODES.has(issue.code)) {
      issues.push({ code: "invalid_value", path: `${path}.code`, message: "provider issue code must be a known ProviderIssue code" });
    }
    if (typeof issue.provider === "string" && !allowedIssueProviders.has(issue.provider)) {
      issues.push({ code: "unexpected_issue", path, message: `unexpected provider issue for ${issue.provider}` });
    }
  });

  const prompt = typeof providerContext.prompt === "string" ? providerContext.prompt : "";
  if (requirePromptBoundary && !prompt.includes("Provider context (read-only, current turn):")) {
    issues.push({ code: "missing_prompt_block", path: "providerContext.prompt", message: "provider prompt must label read-only current-turn context" });
  }

  const staticPrompt = typeof root.staticPrompt === "string" ? root.staticPrompt : "";
  const dynamicPrompt = typeof root.dynamicPrompt === "string" ? root.dynamicPrompt : "";
  const compiledPrompt = typeof root.prompt === "string" ? root.prompt : "";
  if (root.providerContext !== undefined && requirePromptBoundary) {
    if (!staticPrompt.includes("Static instructions") || !dynamicPrompt.includes("Dynamic instructions")) {
      issues.push({ code: "missing_prompt_block", path: "prompt", message: "compiled instruction context must keep static and dynamic prompt blocks separate" });
    }
    if (compiledPrompt && staticPrompt && dynamicPrompt && compiledPrompt.indexOf(staticPrompt) > compiledPrompt.indexOf(dynamicPrompt)) {
      issues.push({ code: "ordering_violation", path: "prompt", message: "static prompt must appear before dynamic provider prompt" });
    }
    for (const forbidden of options.forbiddenStaticSubstrings ?? []) {
      if (forbidden.length > 0 && staticPrompt.includes(forbidden)) {
        issues.push({ code: "dynamic_persisted", path: "staticPrompt", message: `static prompt contains current-turn provider value: ${forbidden}` });
      }
    }
  }

  const uniqueCovered = Array.from(new Set(coveredProviders)).sort();
  const missingProviders = expectedProviderNames.filter((name) => !uniqueCovered.includes(name));
  for (const provider of missingProviders) {
    issues.push({ code: "missing_expected_provider", path: "providerContext.context", message: `missing expected provider: ${provider}` });
  }

  const denominator = 5 + context.length * REQUIRED_CONTEXT_FIELDS.length + expectedProviderNames.length;
  const score = denominator === 0 ? 0 : Math.max(0, (denominator - issues.length) / denominator);
  return { passed: issues.length === 0, score, issues, coveredProviders: uniqueCovered, missingProviders };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function normalizeNames(values: readonly string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))).sort();
}

function validateString(record: Record<string, unknown>, field: string, issues: ProviderContextCoverageIssue[], prefix: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || value.trim().length === 0) {
    issues.push({ code: "invalid_value", path: `${prefix}.${field}`, message: `${field} must be a non-empty string` });
  }
}

function validateBoolean(record: Record<string, unknown>, field: string, issues: ProviderContextCoverageIssue[], prefix: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "boolean") {
    issues.push({ code: "invalid_value", path: `${prefix}.${field}`, message: `${field} must be boolean` });
  }
}

function validateProviderName(record: Record<string, unknown>, field: string, issues: ProviderContextCoverageIssue[], prefix: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || !/^[a-z][a-z0-9_]*$/.test(value)) {
    issues.push({ code: "invalid_value", path: `${prefix}.${field}`, message: `${field} must be stable snake_case` });
  }
}

function isJsonSerializableProviderValue(value: unknown): boolean {
  if (value === null) return true;
  if (["string", "number", "boolean"].includes(typeof value)) return typeof value !== "number" || Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => typeof item === "string");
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
