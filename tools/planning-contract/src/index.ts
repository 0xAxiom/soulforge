/**
 * tools/planning-contract — compile soul planning frontmatter into runtime directives.
 *
 * Implements the GOAP / scratch_pad soul primitive proposed in
 * research/2026-05-16-nous-hermes.md. The soul remains markdown-first; this
 * helper turns its lightweight `planning` metadata into a deterministic artifact
 * an endpoint, tool wrapper, or eval harness can inject before tool dispatch.
 */
import matter from "gray-matter";

export type PlanningMode = "scratchpad" | "explicit-schema" | "interval" | "none";

export type PlanningIssueCode =
  | "invalid_mode"
  | "invalid_interval"
  | "unused_interval"
  | "missing_name"
  | "malformed_frontmatter";

export interface PlanningIssue {
  readonly code: PlanningIssueCode;
  readonly severity: "error" | "warning";
  readonly message: string;
}

export interface SoulPlanningFrontmatter {
  readonly name?: unknown;
  readonly planning?: unknown;
  readonly planning_interval_steps?: unknown;
}

export interface PlanningContract {
  readonly soulName: string;
  readonly mode: PlanningMode;
  readonly intervalSteps: number | null;
  readonly directives: readonly string[];
  readonly promptBlock: string;
}

export interface CompilePlanningContractResult {
  readonly ok: boolean;
  readonly contract: PlanningContract | null;
  readonly issues: readonly PlanningIssue[];
}

export interface CompilePlanningContractOptions {
  readonly defaultMode?: PlanningMode;
  readonly defaultIntervalSteps?: number;
}

const VALID_MODES = new Set<PlanningMode>(["scratchpad", "explicit-schema", "interval", "none"]);

/** Parse a markdown soul and compile its planning frontmatter. */
export function compileSoulPlanningContract(
  soulMarkdown: string,
  options: CompilePlanningContractOptions = {},
): CompilePlanningContractResult {
  try {
    const parsed = matter(soulMarkdown);
    return compilePlanningContract(parsed.data, options);
  } catch (err) {
    return {
      ok: false,
      contract: null,
      issues: [
        {
          code: "malformed_frontmatter",
          severity: "error",
          message: `Could not parse soul frontmatter: ${err instanceof Error ? err.message : String(err)}`,
        },
      ],
    };
  }
}

/** Compile already-parsed soul frontmatter into runtime planning directives. */
export function compilePlanningContract(
  frontmatter: SoulPlanningFrontmatter,
  options: CompilePlanningContractOptions = {},
): CompilePlanningContractResult {
  const issues: PlanningIssue[] = [];
  const defaultMode = options.defaultMode ?? "none";
  const defaultIntervalSteps = options.defaultIntervalSteps ?? 3;

  const soulName = typeof frontmatter.name === "string" && frontmatter.name.trim().length > 0
    ? frontmatter.name.trim()
    : "unknown-soul";
  if (soulName === "unknown-soul") {
    issues.push({
      code: "missing_name",
      severity: "warning",
      message: "Soul frontmatter has no usable name; using unknown-soul in the planning artifact.",
    });
  }

  const mode = normalizeMode(frontmatter.planning, defaultMode, issues);
  const intervalSteps = normalizeInterval(frontmatter.planning_interval_steps, mode, defaultIntervalSteps, issues);

  if (issues.some((issue) => issue.severity === "error")) {
    return { ok: false, contract: null, issues };
  }

  const directives = buildDirectives(mode, intervalSteps);
  const contract: PlanningContract = {
    soulName,
    mode,
    intervalSteps,
    directives,
    promptBlock: formatPlanningPrompt({ soulName, mode, intervalSteps, directives }),
  };

  return { ok: true, contract, issues };
}

export function formatPlanningContract(result: CompilePlanningContractResult): string {
  if (!result.ok || result.contract === null) {
    const issueLines = result.issues.map((issue) => `- ${issue.severity}/${issue.code}: ${issue.message}`);
    return ["Planning contract: invalid", ...issueLines].join("\n");
  }

  const warningLines = result.issues
    .filter((issue) => issue.severity === "warning")
    .map((issue) => `- warning/${issue.code}: ${issue.message}`);
  return [result.contract.promptBlock, ...warningLines].join("\n");
}

function normalizeMode(value: unknown, defaultMode: PlanningMode, issues: PlanningIssue[]): PlanningMode {
  if (value === undefined || value === null || value === "") return defaultMode;
  if (typeof value !== "string" || !VALID_MODES.has(value as PlanningMode)) {
    issues.push({
      code: "invalid_mode",
      severity: "error",
      message: `planning must be one of scratchpad, explicit-schema, interval, none; received ${JSON.stringify(value)}`,
    });
    return "none";
  }
  return value as PlanningMode;
}

function normalizeInterval(
  value: unknown,
  mode: PlanningMode,
  defaultIntervalSteps: number,
  issues: PlanningIssue[],
): number | null {
  if (mode !== "interval") {
    if (value !== undefined) {
      issues.push({
        code: "unused_interval",
        severity: "warning",
        message: "planning_interval_steps is ignored unless planning is interval.",
      });
    }
    return null;
  }

  if (value === undefined || value === null) return defaultIntervalSteps;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 20) {
    issues.push({
      code: "invalid_interval",
      severity: "error",
      message: `planning_interval_steps must be an integer from 1 to 20; received ${JSON.stringify(value)}`,
    });
    return null;
  }
  return value;
}

function buildDirectives(mode: PlanningMode, intervalSteps: number | null): readonly string[] {
  switch (mode) {
    case "scratchpad":
      return [
        "Before the first tool call, write a private goal-oriented plan: goal, known facts, sub-steps, tool sequence, fallback.",
        "Do not call tools speculatively; each call must map to a named sub-step.",
        "Revise the plan when a tool result contradicts a known fact or blocks the next step.",
      ];
    case "explicit-schema":
      return [
        "Before execution, declare the handoff/state record and the ordered step sequence.",
        "Execute only steps that consume declared inputs and write declared outputs.",
        "Stop on schema mismatch instead of repairing state silently.",
      ];
    case "interval": {
      const steps = intervalSteps ?? 3;
      return [
        `Before the first action and every ${String(steps)} action step(s), update known facts and re-check the plan.`,
        "Keep the next action tied to the latest fact list.",
        "If the plan no longer fits the facts, pause and emit the revised step list before continuing.",
      ];
    }
    case "none":
      return ["No pre-tool planning posture declared; execute directly while preserving normal tool guardrails."];
  }
}

function formatPlanningPrompt(contract: Omit<PlanningContract, "promptBlock">): string {
  const interval = contract.intervalSteps === null ? "n/a" : String(contract.intervalSteps);
  const lines = [
    `Planning contract for ${contract.soulName}`,
    `mode: ${contract.mode}`,
    `interval_steps: ${interval}`,
    "directives:",
  ];
  for (const directive of contract.directives) lines.push(`- ${directive}`);
  return lines.join("\n");
}
