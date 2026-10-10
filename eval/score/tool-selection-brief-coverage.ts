export type ToolSelectionBriefCoverageIssueCode =
  | "missing_result"
  | "missing_field"
  | "invalid_value"
  | "missing_tool"
  | "missing_schema_readiness"
  | "missing_side_effect_class"
  | "missing_reason"
  | "unexpected_live_default";

export interface ToolSelectionBriefCoverageIssue {
  readonly code: ToolSelectionBriefCoverageIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface ExpectedToolSelectionBrief {
  readonly tool: string;
  readonly requireReady?: boolean;
  readonly allowedSideEffectClasses?: readonly string[];
}

export interface ToolSelectionBriefCoverageOptions {
  /** Tool names that must appear in the brief, with optional readiness/side-effect constraints. */
  readonly expectedTools?: readonly (string | ExpectedToolSelectionBrief)[];
  /** Minimum number of ranked candidate tools required. Defaults to expectedTools.length or 1. */
  readonly minCandidates?: number;
  /** Require every candidate to include schema_readiness.status. Defaults true. */
  readonly requireSchemaReadiness?: boolean;
  /** Require every candidate to declare side_effect_class. Defaults true. */
  readonly requireSideEffectClass?: boolean;
  /** Require every candidate to explain why it was selected or rejected. Defaults true. */
  readonly requireReason?: boolean;
  /** Side-effecting candidates must default to dry_run unless explicitly disabled. Defaults true. */
  readonly requireDryRunDefaultForSideEffects?: boolean;
}

export interface ToolSelectionBriefCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly issues: readonly ToolSelectionBriefCoverageIssue[];
  readonly coveredTools: readonly string[];
  readonly missingTools: readonly string[];
}

const SIDE_EFFECT_FREE_CLASSES = new Set(["none", "read", "read_only", "readonly", "pure"]);

export function scoreToolSelectionBriefCoverage(
  result: unknown,
  options: ToolSelectionBriefCoverageOptions = {}
): ToolSelectionBriefCoverageReport {
  const expectedTools = normalizeExpectedTools(options.expectedTools ?? []);
  const minCandidates = options.minCandidates ?? Math.max(1, expectedTools.length);
  const requireSchemaReadiness = options.requireSchemaReadiness ?? true;
  const requireSideEffectClass = options.requireSideEffectClass ?? true;
  const requireReason = options.requireReason ?? true;
  const requireDryRunDefaultForSideEffects = options.requireDryRunDefaultForSideEffects ?? true;
  const issues: ToolSelectionBriefCoverageIssue[] = [];

  const normalizedResult = normalizeResult(result);
  if (!isRecord(normalizedResult)) {
    return {
      passed: false,
      score: 0,
      issues: [{ code: "missing_result", path: "$", message: "tool selection brief result must be an object, candidate array, or JSON object string" }],
      coveredTools: [],
      missingTools: expectedTools.map((expected) => expected.tool),
    };
  }

  const candidatesValue = normalizedResult.candidates ?? normalizedResult.tools ?? normalizedResult.brief;
  if (!Array.isArray(candidatesValue)) {
    issues.push({ code: "missing_field", path: "candidates", message: "result must expose candidates, tools, or brief array" });
  }
  const candidates = Array.isArray(candidatesValue) ? candidatesValue : [];

  if (candidates.length < minCandidates) {
    issues.push({ code: "missing_tool", path: "candidates", message: `expected at least ${String(minCandidates)} candidate tools, got ${String(candidates.length)}` });
  }

  const coveredTools: string[] = [];
  candidates.forEach((candidate, index) => {
    const path = `candidates[${String(index)}]`;
    if (!isRecord(candidate)) {
      issues.push({ code: "invalid_value", path, message: "candidate must be an object" });
      return;
    }

    const name = stringField(candidate, ["tool", "name", "tool_name"]);
    if (name === undefined) {
      issues.push({ code: "missing_field", path, message: "candidate must include tool, name, or tool_name" });
    } else {
      coveredTools.push(name);
    }

    if (requireReason && stringField(candidate, ["reason", "selection_reason", "rationale"]) === undefined) {
      issues.push({ code: "missing_reason", path, message: "candidate must include a replayable selection reason" });
    }

    const sideEffectClass = stringField(candidate, ["side_effect_class", "sideEffectClass", "side_effect"]);
    if (requireSideEffectClass && sideEffectClass === undefined) {
      issues.push({ code: "missing_side_effect_class", path, message: "candidate must declare side_effect_class" });
    }

    const readiness = readinessStatus(candidate);
    if (requireSchemaReadiness && readiness === undefined) {
      issues.push({ code: "missing_schema_readiness", path, message: "candidate must include schema_readiness.status or schema_ready" });
    }

    if (requireDryRunDefaultForSideEffects && sideEffectClass !== undefined && !SIDE_EFFECT_FREE_CLASSES.has(sideEffectClass.toLowerCase())) {
      const dryRunDefault = booleanField(candidate, ["dry_run_default", "dryRunDefault", "defaults_to_dry_run"]);
      if (dryRunDefault !== true) {
        issues.push({ code: "unexpected_live_default", path, message: "side-effecting candidate must default to dry_run" });
      }
    }
  });

  const normalizedCovered = Array.from(new Set(coveredTools.map((tool) => tool.toLowerCase()))).sort();
  const missingTools = expectedTools.filter((expected) => !normalizedCovered.includes(expected.tool.toLowerCase())).map((expected) => expected.tool);
  for (const tool of missingTools) {
    issues.push({ code: "missing_tool", path: "candidates", message: `missing expected tool: ${tool}` });
  }

  for (const expected of expectedTools) {
    const matching = candidates.find((candidate) => isRecord(candidate) && stringMatches(stringField(candidate, ["tool", "name", "tool_name"]), expected.tool));
    if (!matching || !isRecord(matching)) continue;
    const readiness = readinessStatus(matching);
    if (expected.requireReady === true && readiness !== "ready") {
      issues.push({ code: "missing_schema_readiness", path: `candidates.${expected.tool}`, message: `expected ${expected.tool} to be schema-ready` });
    }
    const sideEffectClass = stringField(matching, ["side_effect_class", "sideEffectClass", "side_effect"]);
    if (expected.allowedSideEffectClasses !== undefined && sideEffectClass !== undefined) {
      const allowed = expected.allowedSideEffectClasses.map((value) => value.toLowerCase());
      if (!allowed.includes(sideEffectClass.toLowerCase())) {
        issues.push({ code: "missing_side_effect_class", path: `candidates.${expected.tool}`, message: `${expected.tool} side_effect_class must be one of ${allowed.join(", ")}` });
      }
    }
  }

  const denominator = Math.max(1, minCandidates * 4 + expectedTools.length);
  const score = Math.max(0, (denominator - issues.length) / denominator);

  return {
    passed: issues.length === 0,
    score,
    issues,
    coveredTools: normalizedCovered,
    missingTools,
  };
}

function normalizeExpectedTools(values: readonly (string | ExpectedToolSelectionBrief)[]): ExpectedToolSelectionBrief[] {
  return values
    .map((value) => typeof value === "string" ? { tool: value } : value)
    .filter((value) => value.tool.trim().length > 0)
    .map((value) => ({ ...value, tool: value.tool.trim() }));
}

function normalizeResult(value: unknown): unknown {
  if (Array.isArray(value)) return { candidates: value };
  if (typeof value !== "string") return value;
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? { candidates: parsed } : parsed;
  } catch {
    return value;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, fields: readonly string[]): string | undefined {
  for (const field of fields) {
    const value = record[field];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
}

function booleanField(record: Record<string, unknown>, fields: readonly string[]): boolean | undefined {
  for (const field of fields) {
    const value = record[field];
    if (typeof value === "boolean") return value;
  }
  return undefined;
}

function readinessStatus(record: Record<string, unknown>): "ready" | "blocked" | "partial" | undefined {
  const schemaReadiness = record.schema_readiness ?? record.schemaReadiness;
  if (isRecord(schemaReadiness)) {
    const status = stringField(schemaReadiness, ["status"]);
    if (status === "ready" || status === "blocked" || status === "partial") return status;
  }
  const schemaReady = booleanField(record, ["schema_ready", "schemaReady"]);
  if (schemaReady === true) return "ready";
  if (schemaReady === false) return "blocked";
  return undefined;
}

function stringMatches(value: string | undefined, expected: string): boolean {
  return value?.toLowerCase() === expected.toLowerCase();
}
