export type CapabilityMatrixCoverageIssueCode =
  | "missing_report"
  | "missing_field"
  | "invalid_value"
  | "count_mismatch"
  | "missing_expected_tool"
  | "duplicate_tool"
  | "not_ready"
  | "blocking_issue";

export interface CapabilityMatrixCoverageIssue {
  readonly code: CapabilityMatrixCoverageIssueCode;
  readonly path: string;
  readonly message: string;
  readonly tool?: string;
}

export interface CapabilityMatrixCoverageOptions {
  readonly expectedTools?: readonly string[];
  readonly targetNetwork?: string;
  readonly requireReady?: boolean;
}

export interface CapabilityMatrixCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly issues: readonly CapabilityMatrixCoverageIssue[];
  readonly coveredTools: readonly string[];
  readonly missingTools: readonly string[];
}

interface EntryLike {
  readonly tool?: { readonly name?: unknown };
  readonly network_scope?: unknown;
  readonly side_effects?: unknown;
  readonly supported_on_target?: unknown;
  readonly context_label?: unknown;
  readonly issues?: unknown;
}

interface MatrixLike {
  readonly total_tools?: unknown;
  readonly target_network?: unknown;
  readonly entries?: unknown;
  readonly issues?: unknown;
  readonly ready_for_dispatch?: unknown;
}

/**
 * Score the pre-dispatch capability matrix before a planner or MCP server trusts it.
 * This is intentionally independent of buildCapabilityMatrix so persisted or remote
 * reports are checked for structural integrity instead of being trusted by shape alone.
 */
export function scoreCapabilityMatrixCoverage(
  report: unknown,
  options: CapabilityMatrixCoverageOptions = {}
): CapabilityMatrixCoverageReport {
  const issues: CapabilityMatrixCoverageIssue[] = [];
  const expected = [...new Set(options.expectedTools ?? [])];
  const coveredTools: string[] = [];

  if (!isRecord(report)) {
    return {
      passed: false,
      score: 0,
      issues: [{ code: "missing_report", path: "$", message: "capability matrix must be an object" }],
      coveredTools: [],
      missingTools: expected,
    };
  }

  const matrix = report as MatrixLike;
  if (!isNonNegativeInteger(matrix.total_tools)) {
    issues.push({ code: "missing_field", path: "total_tools", message: "total_tools must be a non-negative integer" });
  }
  if (options.targetNetwork !== undefined && matrix.target_network !== options.targetNetwork) {
    issues.push({ code: "invalid_value", path: "target_network", message: `target_network must be ${options.targetNetwork}` });
  }
  if (!Array.isArray(matrix.entries)) {
    issues.push({ code: "missing_field", path: "entries", message: "entries must be an array" });
  }
  if (!Array.isArray(matrix.issues)) {
    issues.push({ code: "missing_field", path: "issues", message: "issues must be an array" });
  }

  const entries = Array.isArray(matrix.entries) ? matrix.entries as EntryLike[] : [];
  const seen = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    const path = `entries[${String(index)}]`;
    const name = isRecord(entry) && isRecord(entry.tool) && typeof entry.tool.name === "string" ? entry.tool.name : undefined;
    if (name === undefined || name.trim() === "") {
      issues.push({ code: "missing_field", path: `${path}.tool.name`, message: "entry tool.name is required" });
      continue;
    }
    if (seen.has(name)) {
      issues.push({ code: "duplicate_tool", path: `${path}.tool.name`, tool: name, message: `tool appears more than once: ${name}` });
    }
    seen.add(name);
    coveredTools.push(name);
    if (!Array.isArray(entry.network_scope) || entry.network_scope.length === 0) {
      issues.push({ code: "missing_field", path: `${path}.network_scope`, tool: name, message: "network_scope must be non-empty" });
    }
    if (!Array.isArray(entry.side_effects) || entry.side_effects.length === 0) {
      issues.push({ code: "missing_field", path: `${path}.side_effects`, tool: name, message: "side_effects must be non-empty" });
    }
    if (typeof entry.supported_on_target !== "boolean") {
      issues.push({ code: "invalid_value", path: `${path}.supported_on_target`, tool: name, message: "supported_on_target must be boolean" });
    }
    if (typeof entry.context_label !== "string" || entry.context_label.length === 0) {
      issues.push({ code: "missing_field", path: `${path}.context_label`, tool: name, message: "context_label is required" });
    }
  }

  if (isNonNegativeInteger(matrix.total_tools) && matrix.total_tools !== entries.length) {
    issues.push({ code: "count_mismatch", path: "total_tools", message: `total_tools must equal entries.length (${String(entries.length)})` });
  }

  const missingTools = expected.filter((tool) => !seen.has(tool));
  for (const tool of missingTools) {
    issues.push({ code: "missing_expected_tool", path: "entries", tool, message: `expected tool is absent: ${tool}` });
  }

  const matrixIssues = Array.isArray(matrix.issues) ? matrix.issues as Array<Record<string, unknown>> : [];
  const blocking = matrixIssues.filter((issue) => issue.severity === "error");
  if (blocking.length > 0) {
    issues.push({ code: "blocking_issue", path: "issues", message: `${String(blocking.length)} blocking capability issue(s) remain` });
  }
  if (options.requireReady === true && matrix.ready_for_dispatch !== true) {
    issues.push({ code: "not_ready", path: "ready_for_dispatch", message: "matrix is not ready for dispatch" });
  }

  const checks = Math.max(1, 6 + expected.length);
  const failures = new Set(issues.map((issue) => `${issue.code}:${issue.path}:${issue.tool ?? ""}`)).size;
  return {
    passed: issues.length === 0,
    score: Math.max(0, (checks - Math.min(checks, failures)) / checks),
    issues,
    coveredTools,
    missingTools,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
