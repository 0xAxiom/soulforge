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

export type ScratchpadPlanIssueCode =
  | "empty_goal"
  | "no_subgoals"
  | "empty_subgoal"
  | "duplicate_subgoal_id"
  | "no_actions"
  | "empty_action_id"
  | "duplicate_action_id"
  | "unknown_subgoal"
  | "missing_action_reason"
  | "missing_fallback"
  | "speculative_action";

export interface ScratchpadPlanIssue {
  readonly code: ScratchpadPlanIssueCode;
  readonly severity: "error" | "warning";
  readonly target: string;
  readonly message: string;
}

export interface ScratchpadSubgoal {
  readonly id: string;
  readonly goal: string;
}

export interface ScratchpadAction {
  readonly id: string;
  readonly subgoalId: string;
  readonly description: string;
  readonly toolName?: string;
  readonly reason: string;
  readonly reads?: readonly string[];
  readonly writes?: readonly string[];
}

export interface DraftScratchpadPlanInput {
  readonly goal: string;
  readonly knownFacts?: readonly string[];
  readonly subgoals: readonly ScratchpadSubgoal[];
  readonly actions: readonly ScratchpadAction[];
  readonly fallback: string;
}

export interface ScratchpadPlan {
  readonly goal: string;
  readonly knownFacts: readonly string[];
  readonly subgoals: readonly ScratchpadSubgoal[];
  readonly actions: readonly ScratchpadAction[];
  readonly fallback: string;
  readonly promptBlock: string;
}

export interface DraftScratchpadPlanResult {
  readonly ok: boolean;
  readonly plan: ScratchpadPlan | null;
  readonly issues: readonly ScratchpadPlanIssue[];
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

/**
 * Build a replayable GOAP scratchpad block from caller-declared subgoals and
 * actions. The function is intentionally deterministic and does not invent
 * plans; it validates that every tool call is tied to a named subgoal and has
 * a reason before the caller injects the block before dispatch.
 */
export function draftScratchpadPlan(input: DraftScratchpadPlanInput): DraftScratchpadPlanResult {
  const issues: ScratchpadPlanIssue[] = [];
  const goal = input.goal.trim();
  const fallback = input.fallback.trim();
  const knownFacts = normalizeNonEmptyStrings(input.knownFacts ?? []);
  const subgoals: ScratchpadSubgoal[] = [];
  const actions: ScratchpadAction[] = [];
  const subgoalIds = new Set<string>();
  const actionIds = new Set<string>();

  if (goal.length === 0) {
    addScratchpadIssue(issues, "empty_goal", "goal", "Scratchpad plan goal must not be empty.");
  }
  if (input.subgoals.length === 0) {
    addScratchpadIssue(issues, "no_subgoals", "subgoals", "Scratchpad plan needs at least one subgoal.");
  }
  if (input.actions.length === 0) {
    addScratchpadIssue(issues, "no_actions", "actions", "Scratchpad plan needs at least one action.");
  }
  if (fallback.length === 0) {
    addScratchpadIssue(issues, "missing_fallback", "fallback", "Scratchpad plan needs an explicit fallback.");
  }

  for (const subgoal of input.subgoals) {
    const id = subgoal.id.trim();
    const subgoalText = subgoal.goal.trim();
    if (id.length === 0 || subgoalText.length === 0) {
      addScratchpadIssue(issues, "empty_subgoal", subgoal.id || "subgoal", "Subgoal id and goal must be non-empty.");
      continue;
    }
    if (subgoalIds.has(id)) {
      addScratchpadIssue(issues, "duplicate_subgoal_id", id, `Subgoal id ${id} is declared more than once.`);
      continue;
    }
    subgoalIds.add(id);
    subgoals.push({ id, goal: subgoalText });
  }

  for (const action of input.actions) {
    const id = action.id.trim();
    const subgoalId = action.subgoalId.trim();
    const description = action.description.trim();
    const reason = action.reason.trim();
    const toolName = action.toolName?.trim();

    if (id.length === 0 || description.length === 0) {
      addScratchpadIssue(issues, "empty_action_id", action.id || "action", "Action id and description must be non-empty.");
      continue;
    }
    if (actionIds.has(id)) {
      addScratchpadIssue(issues, "duplicate_action_id", id, `Action id ${id} is declared more than once.`);
      continue;
    }
    if (!subgoalIds.has(subgoalId)) {
      addScratchpadIssue(issues, "unknown_subgoal", id, `Action ${id} references unknown subgoal ${subgoalId}.`);
    }
    if (reason.length === 0) {
      addScratchpadIssue(issues, "missing_action_reason", id, `Action ${id} needs a reason tied to its subgoal.`);
    }
    if (toolName !== undefined && toolName.length > 0 && (reason.length === 0 || subgoalId.length === 0)) {
      addScratchpadIssue(issues, "speculative_action", id, `Tool action ${id} is speculative because it lacks a reason or subgoal link.`);
    }

    actionIds.add(id);
    actions.push({
      id,
      subgoalId,
      description,
      ...(toolName !== undefined && toolName.length > 0 ? { toolName } : {}),
      reason,
      ...(action.reads !== undefined ? { reads: normalizeNonEmptyStrings(action.reads) } : {}),
      ...(action.writes !== undefined ? { writes: normalizeNonEmptyStrings(action.writes) } : {}),
    });
  }

  if (issues.some((issue) => issue.severity === "error")) {
    return { ok: false, plan: null, issues };
  }

  const plan: ScratchpadPlan = {
    goal,
    knownFacts,
    subgoals,
    actions,
    fallback,
    promptBlock: formatScratchpadPlan({ goal, knownFacts, subgoals, actions, fallback }),
  };
  return { ok: true, plan, issues };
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

function addScratchpadIssue(
  issues: ScratchpadPlanIssue[],
  code: ScratchpadPlanIssueCode,
  target: string,
  message: string,
): void {
  issues.push({ code, severity: "error", target, message });
}

function normalizeNonEmptyStrings(values: readonly string[]): readonly string[] {
  return values.map((value) => value.trim()).filter((value) => value.length > 0);
}

function formatScratchpadPlan(plan: Omit<ScratchpadPlan, "promptBlock">): string {
  const lines = ["<scratch_pad>", `goal: ${plan.goal}`, "known_facts:"];
  if (plan.knownFacts.length === 0) {
    lines.push("- none declared");
  } else {
    for (const fact of plan.knownFacts) lines.push(`- ${fact}`);
  }

  lines.push("subgoals:");
  for (const subgoal of plan.subgoals) lines.push(`- ${subgoal.id}: ${subgoal.goal}`);

  lines.push("actions:");
  for (const action of plan.actions) {
    const tool = action.toolName === undefined ? "no-tool" : action.toolName;
    lines.push(`- ${action.id} [${action.subgoalId}] ${action.description}`);
    lines.push(`  tool: ${tool}`);
    lines.push(`  reason: ${action.reason}`);
    if (action.reads !== undefined && action.reads.length > 0) lines.push(`  reads: ${action.reads.join(", ")}`);
    if (action.writes !== undefined && action.writes.length > 0) lines.push(`  writes: ${action.writes.join(", ")}`);
  }

  lines.push(`fallback: ${plan.fallback}`);
  lines.push("</scratch_pad>");
  return lines.join("\n");
}
