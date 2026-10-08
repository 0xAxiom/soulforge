export type LocalToolManifestCoverageIssueCode =
  | "missing_manifest"
  | "missing_field"
  | "invalid_value"
  | "count_mismatch"
  | "missing_expected_tool"
  | "unsafe_context_tool"
  | "missing_schema"
  | "missing_dry_run_default"
  | "missing_network_scope"
  | "missing_issue_echo";

export interface LocalToolManifestCoverageIssue {
  readonly code: LocalToolManifestCoverageIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface LocalToolManifestCoverageOptions {
  /** Tool names that must be present in manifest.entries. */
  readonly expectedToolNames?: readonly string[];
  /** Require manifest.ready_for_context === true. Defaults to true. */
  readonly requireReadyForContext?: boolean;
  /** Require every entry with no entry-level errors to be context_safe. Defaults to true. */
  readonly requireContextSafeEntries?: boolean;
  /** Require input_schema/output_schema on every entry. Defaults to true. */
  readonly requireSchemas?: boolean;
  /** Require non-read tools to declare dry_run_default: true. Defaults to true. */
  readonly requireDryRunForSideEffects?: boolean;
  /** Require economic tools to declare at least one network. Defaults to true. */
  readonly requireNetworkScopeForEconomicTools?: boolean;
}

export interface LocalToolManifestCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly issues: readonly LocalToolManifestCoverageIssue[];
  readonly coveredTools: readonly string[];
  readonly missingTools: readonly string[];
}

const REQUIRED_MANIFEST_FIELDS = ["manifest_id", "generated_from", "tool_count", "entries", "issues", "ready_for_context"] as const;
const REQUIRED_ENTRY_FIELDS = ["name", "source_path", "description", "side_effect", "tags", "networks", "dry_run_default", "context_safe", "issues"] as const;
const SIDE_EFFECTS = new Set(["read", "write", "economic", "publish", "admin"]);

export function scoreLocalToolManifestCoverage(
  manifest: unknown,
  options: LocalToolManifestCoverageOptions = {}
): LocalToolManifestCoverageReport {
  const issues: LocalToolManifestCoverageIssue[] = [];
  const expectedToolNames = normalizeNames(options.expectedToolNames ?? []);
  const requireReady = options.requireReadyForContext ?? true;
  const requireContextSafe = options.requireContextSafeEntries ?? true;
  const requireSchemas = options.requireSchemas ?? true;
  const requireDryRun = options.requireDryRunForSideEffects ?? true;
  const requireEconomicNetworks = options.requireNetworkScopeForEconomicTools ?? true;

  if (!isRecord(manifest)) {
    return {
      passed: false,
      score: 0,
      issues: [{ code: "missing_manifest", path: "$", message: "local tool manifest must be an object" }],
      coveredTools: [],
      missingTools: expectedToolNames,
    };
  }

  for (const field of REQUIRED_MANIFEST_FIELDS) {
    if (manifest[field] === undefined || manifest[field] === null) {
      issues.push({ code: "missing_field", path: field, message: `missing required manifest field: ${field}` });
    }
  }

  validateString(manifest, "manifest_id", /^[a-f0-9]{64}$/i, issues);
  validateLiteral(manifest, "generated_from", "local-descriptors", issues);
  validateNumber(manifest, "tool_count", issues, { integer: true, min: 0 });
  validateBoolean(manifest, "ready_for_context", issues);
  if (!Array.isArray(manifest.entries)) {
    issues.push({ code: "invalid_value", path: "entries", message: "entries must be an array" });
  }
  if (!Array.isArray(manifest.issues)) {
    issues.push({ code: "invalid_value", path: "issues", message: "issues must be an array" });
  }
  if (requireReady && manifest.ready_for_context !== true) {
    issues.push({ code: "invalid_value", path: "ready_for_context", message: "manifest must be ready for context" });
  }

  const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
  if (typeof manifest.tool_count === "number" && Number.isInteger(manifest.tool_count) && manifest.tool_count !== entries.length) {
    issues.push({ code: "count_mismatch", path: "tool_count", message: `tool_count=${String(manifest.tool_count)} but entries.length=${String(entries.length)}` });
  }

  const coveredTools: string[] = [];
  const manifestIssueKeys = new Set(
    (Array.isArray(manifest.issues) ? manifest.issues : [])
      .filter(isRecord)
      .map((issue) => `${String(issue.tool ?? "")}:${String(issue.code ?? "")}`)
  );

  entries.forEach((entry, index) => {
    const path = `entries[${String(index)}]`;
    if (!isRecord(entry)) {
      issues.push({ code: "invalid_value", path, message: "manifest entry must be an object" });
      return;
    }

    for (const field of REQUIRED_ENTRY_FIELDS) {
      if (entry[field] === undefined || entry[field] === null) {
        issues.push({ code: "missing_field", path: `${path}.${field}`, message: `missing required entry field: ${field}` });
      }
    }

    const name = typeof entry.name === "string" ? entry.name : "";
    if (name.length > 0) coveredTools.push(name);
    validateString(entry, "name", /^[a-z][a-z0-9-]{1,63}$/, issues, path);
    validateString(entry, "source_path", /^tools\/(?!.*\.\.)(?!.*\/\.)(?!.*\/\/).+\.ts$/, issues, path);
    validateString(entry, "description", /\S.{10,}/, issues, path);
    validateEnum(entry, "side_effect", SIDE_EFFECTS, issues, path);
    validateStringArray(entry, "tags", issues, path);
    validateStringArray(entry, "networks", issues, path);
    validateBoolean(entry, "dry_run_default", issues, path);
    validateBoolean(entry, "context_safe", issues, path);
    if (!Array.isArray(entry.issues)) {
      issues.push({ code: "invalid_value", path: `${path}.issues`, message: "entry issues must be an array" });
    }

    if (requireSchemas) {
      if (!isRecord(entry.input_schema)) issues.push({ code: "missing_schema", path: `${path}.input_schema`, message: `${name || path} must expose input_schema for model context` });
      if (!isRecord(entry.output_schema)) issues.push({ code: "missing_schema", path: `${path}.output_schema`, message: `${name || path} must expose output_schema for model context` });
    }

    const sideEffect = typeof entry.side_effect === "string" ? entry.side_effect : "";
    if (requireDryRun && sideEffect !== "" && sideEffect !== "read" && entry.dry_run_default !== true) {
      issues.push({ code: "missing_dry_run_default", path: `${path}.dry_run_default`, message: `${name || path} is side-effecting and must default to dry-run` });
    }

    if (requireEconomicNetworks && sideEffect === "economic" && (!Array.isArray(entry.networks) || entry.networks.length === 0)) {
      issues.push({ code: "missing_network_scope", path: `${path}.networks`, message: `${name || path} is economic and must declare network scope` });
    }

    const entryIssues = Array.isArray(entry.issues) ? entry.issues.filter(isRecord) : [];
    const hasEntryError = entryIssues.some((issue) => issue.severity === "error");
    if (requireContextSafe && !hasEntryError && entry.context_safe !== true) {
      issues.push({ code: "unsafe_context_tool", path: `${path}.context_safe`, message: `${name || path} has no entry errors but is not context_safe` });
    }

    for (const entryIssue of entryIssues) {
      const key = `${String(entryIssue.tool ?? name)}:${String(entryIssue.code ?? "")}`;
      if (!manifestIssueKeys.has(key)) {
        issues.push({ code: "missing_issue_echo", path: `${path}.issues`, message: `entry issue ${key} is not echoed in manifest.issues` });
      }
    }
  });

  const missingTools = expectedToolNames.filter((name) => !coveredTools.includes(name));
  for (const tool of missingTools) {
    issues.push({ code: "missing_expected_tool", path: "entries", message: `missing expected tool: ${tool}` });
  }

  const denominator = REQUIRED_MANIFEST_FIELDS.length + entries.length * REQUIRED_ENTRY_FIELDS.length + expectedToolNames.length;
  const score = denominator === 0 ? 0 : Math.max(0, (denominator - issues.length) / denominator);

  return {
    passed: issues.length === 0,
    score,
    issues,
    coveredTools: [...new Set(coveredTools)].sort(),
    missingTools,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeNames(values: readonly string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))).sort();
}

function validateString(record: Record<string, unknown>, field: string, pattern: RegExp, issues: LocalToolManifestCoverageIssue[], prefix?: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || !pattern.test(value)) {
    issues.push({ code: "invalid_value", path: prefix ? `${prefix}.${field}` : field, message: `${field} must be a string matching ${pattern.toString()}` });
  }
}

function validateLiteral(record: Record<string, unknown>, field: string, expected: string, issues: LocalToolManifestCoverageIssue[]): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (value !== expected) {
    issues.push({ code: "invalid_value", path: field, message: `${field} must equal ${expected}` });
  }
}

function validateEnum(record: Record<string, unknown>, field: string, allowed: ReadonlySet<string>, issues: LocalToolManifestCoverageIssue[], prefix: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || !allowed.has(value)) {
    issues.push({ code: "invalid_value", path: `${prefix}.${field}`, message: `${field} must be one of: ${Array.from(allowed).join(", ")}` });
  }
}

function validateNumber(record: Record<string, unknown>, field: string, issues: LocalToolManifestCoverageIssue[], options: { readonly integer?: boolean; readonly min?: number }): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  const valid = typeof value === "number" && Number.isFinite(value) && (!options.integer || Number.isInteger(value)) && (options.min === undefined || value >= options.min);
  if (!valid) {
    issues.push({ code: "invalid_value", path: field, message: `${field} must be a finite${options.integer ? " integer" : " number"}${options.min === undefined ? "" : ` >= ${String(options.min)}`}` });
  }
}

function validateBoolean(record: Record<string, unknown>, field: string, issues: LocalToolManifestCoverageIssue[], prefix?: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "boolean") {
    issues.push({ code: "invalid_value", path: prefix ? `${prefix}.${field}` : field, message: `${field} must be boolean` });
  }
}

function validateStringArray(record: Record<string, unknown>, field: string, issues: LocalToolManifestCoverageIssue[], prefix: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.length === 0)) {
    issues.push({ code: "invalid_value", path: `${prefix}.${field}`, message: `${field} must be a string array` });
  }
}
