import type { FilterConfig } from "./types.js";

export type ExecutionCheckKind = "spending_cap" | "domain_allowlist" | "pii_input" | "rate_limit";
export type PostExecutionCheckKind = "pii_output" | "schema_validation" | "cost_accounting";

export interface CompileFilterConfigIssue {
  readonly code:
    | "invalid_pre_execution_checks"
    | "invalid_post_execution_checks"
    | "invalid_check_kind"
    | "missing_limit"
    | "invalid_limit"
    | "missing_domains"
    | "invalid_domains"
    | "missing_patterns"
    | "invalid_patterns"
    | "missing_tools"
    | "invalid_tools";
  readonly path: string;
  readonly message: string;
}

export interface CompileFilterConfigResult {
  readonly ok: boolean;
  readonly config: FilterConfig;
  readonly preChecks: readonly ExecutionCheckKind[];
  readonly postChecks: readonly PostExecutionCheckKind[];
  readonly issues: readonly CompileFilterConfigIssue[];
}

interface CheckObject {
  readonly kind?: unknown;
  readonly limit_usd?: unknown;
  readonly domains?: unknown;
  readonly patterns?: unknown;
  readonly unauthorized_tools?: unknown;
  readonly max_calls_per_tool?: unknown;
}

const DEFAULT_POST_CHECKS: readonly PostExecutionCheckKind[] = ["schema_validation", "cost_accounting"];

/**
 * Compile soul frontmatter execution check declarations into ExecutionFilter config.
 *
 * This makes `pre_execution_checks` / `post_execution_checks` executable instead
 * of leaving filter policy as prose. The compiler is side-effect free and fails
 * closed by returning named issues for malformed declarations.
 */
export function compileFilterConfigFromSoulFrontmatter(frontmatter: Record<string, unknown>): CompileFilterConfigResult {
  const issues: CompileFilterConfigIssue[] = [];
  const configDraft: {
    spendingCapUsd?: number;
    domainAllowlist?: readonly string[];
    piiPatterns?: readonly string[];
    piiUnauthorizedTools?: readonly string[];
    maxCallsPerTool?: Readonly<Record<string, number>>;
  } = {};
  const preChecks: ExecutionCheckKind[] = [];

  const pre = frontmatter["pre_execution_checks"];
  if (pre !== undefined) {
    if (!Array.isArray(pre)) {
      issues.push(issue("invalid_pre_execution_checks", "pre_execution_checks", "pre_execution_checks must be an array"));
    } else {
      pre.forEach((raw, index) => {
        if (!isRecord(raw)) {
          issues.push(issue("invalid_pre_execution_checks", `pre_execution_checks.${String(index)}`, "pre_execution_checks entries must be objects"));
          return;
        }
        compilePreCheck(raw, index, configDraft, preChecks, issues);
      });
    }
  }

  const postChecks = compilePostChecks(frontmatter["post_execution_checks"], issues);

  const config: FilterConfig = {
    ...(configDraft.spendingCapUsd !== undefined ? { spendingCapUsd: configDraft.spendingCapUsd } : {}),
    ...(configDraft.domainAllowlist !== undefined ? { domainAllowlist: configDraft.domainAllowlist } : {}),
    ...(configDraft.piiPatterns !== undefined ? { piiPatterns: configDraft.piiPatterns } : {}),
    ...(configDraft.piiUnauthorizedTools !== undefined ? { piiUnauthorizedTools: configDraft.piiUnauthorizedTools } : {}),
    ...(configDraft.maxCallsPerTool !== undefined ? { maxCallsPerTool: configDraft.maxCallsPerTool } : {}),
  };

  return {
    ok: issues.length === 0,
    config,
    preChecks,
    postChecks,
    issues,
  };
}

export function formatFilterConfigCompilation(result: CompileFilterConfigResult): string {
  const lines = [
    `execution filter config: ${result.ok ? "ok" : "invalid"}`,
    `pre: ${result.preChecks.length === 0 ? "none" : result.preChecks.join(", ")}`,
    `post: ${result.postChecks.join(", ")}`,
  ];
  if (result.issues.length > 0) {
    lines.push("issues:");
    for (const item of result.issues) {
      lines.push(`- ${item.code} at ${item.path}: ${item.message}`);
    }
  }
  return lines.join("\n");
}

function compilePreCheck(
  raw: Record<string, unknown>,
  index: number,
  configDraft: {
    spendingCapUsd?: number;
    domainAllowlist?: readonly string[];
    piiPatterns?: readonly string[];
    piiUnauthorizedTools?: readonly string[];
    maxCallsPerTool?: Readonly<Record<string, number>>;
  },
  preChecks: ExecutionCheckKind[],
  issues: CompileFilterConfigIssue[]
): void {
  const check = raw as CheckObject;
  const path = `pre_execution_checks.${String(index)}`;
  const kind = check.kind;
  if (!isExecutionCheckKind(kind)) {
    issues.push(issue("invalid_check_kind", `${path}.kind`, "kind must be spending_cap, domain_allowlist, pii_input, or rate_limit"));
    return;
  }
  preChecks.push(kind);

  if (kind === "spending_cap") {
    const limit = check.limit_usd;
    if (limit === undefined) {
      issues.push(issue("missing_limit", `${path}.limit_usd`, "spending_cap requires limit_usd"));
    } else if (!isPositiveFiniteNumber(limit)) {
      issues.push(issue("invalid_limit", `${path}.limit_usd`, "limit_usd must be a positive finite number"));
    } else {
      configDraft.spendingCapUsd = limit;
    }
  }

  if (kind === "domain_allowlist") {
    const domains = check.domains;
    if (domains === undefined) {
      issues.push(issue("missing_domains", `${path}.domains`, "domain_allowlist requires domains"));
    } else if (!isNonEmptyStringArray(domains)) {
      issues.push(issue("invalid_domains", `${path}.domains`, "domains must be a non-empty string array"));
    } else {
      configDraft.domainAllowlist = domains;
    }
  }

  if (kind === "pii_input") {
    const patterns = check.patterns;
    const tools = check.unauthorized_tools;
    if (patterns === undefined) {
      issues.push(issue("missing_patterns", `${path}.patterns`, "pii_input requires patterns"));
    } else if (!isNonEmptyStringArray(patterns)) {
      issues.push(issue("invalid_patterns", `${path}.patterns`, "patterns must be a non-empty string array"));
    } else {
      configDraft.piiPatterns = patterns;
    }
    if (tools === undefined) {
      issues.push(issue("missing_tools", `${path}.unauthorized_tools`, "pii_input requires unauthorized_tools"));
    } else if (!isNonEmptyStringArray(tools)) {
      issues.push(issue("invalid_tools", `${path}.unauthorized_tools`, "unauthorized_tools must be a non-empty string array"));
    } else {
      configDraft.piiUnauthorizedTools = tools;
    }
  }

  if (kind === "rate_limit") {
    const value = check.max_calls_per_tool;
    if (!isRateLimitMap(value)) {
      issues.push(issue("invalid_limit", `${path}.max_calls_per_tool`, "rate_limit requires a map of tool names to positive integer limits"));
    } else {
      configDraft.maxCallsPerTool = value;
    }
  }
}

function compilePostChecks(value: unknown, issues: CompileFilterConfigIssue[]): readonly PostExecutionCheckKind[] {
  if (value === undefined) return DEFAULT_POST_CHECKS;
  if (!Array.isArray(value)) {
    issues.push(issue("invalid_post_execution_checks", "post_execution_checks", "post_execution_checks must be an array"));
    return DEFAULT_POST_CHECKS;
  }
  const checks: PostExecutionCheckKind[] = [];
  value.forEach((item, index) => {
    if (isPostExecutionCheckKind(item)) {
      checks.push(item);
    } else {
      issues.push(issue("invalid_post_execution_checks", `post_execution_checks.${String(index)}`, "post check must be pii_output, schema_validation, or cost_accounting"));
    }
  });
  return checks.length === 0 ? DEFAULT_POST_CHECKS : [...new Set(checks)];
}

function isExecutionCheckKind(value: unknown): value is ExecutionCheckKind {
  return value === "spending_cap" || value === "domain_allowlist" || value === "pii_input" || value === "rate_limit";
}

function isPostExecutionCheckKind(value: unknown): value is PostExecutionCheckKind {
  return value === "pii_output" || value === "schema_validation" || value === "cost_accounting";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isNonEmptyStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string" && item.trim().length > 0);
}

function isRateLimitMap(value: unknown): value is Readonly<Record<string, number>> {
  if (!isRecord(value)) return false;
  const entries = Object.entries(value);
  return entries.length > 0 && entries.every(([key, limit]) => key.trim().length > 0 && typeof limit === "number" && Number.isInteger(limit) && limit > 0);
}

function issue(code: CompileFilterConfigIssue["code"], path: string, message: string): CompileFilterConfigIssue {
  return { code, path, message };
}
