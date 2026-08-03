import { createHash } from "node:crypto";

export interface CodeActToolContract {
  readonly name: string;
  readonly description: string;
  readonly inputSchema?: Readonly<Record<string, unknown>>;
  readonly outputSchema?: Readonly<Record<string, unknown>>;
  readonly sideEffect?: "none" | "read" | "write" | "spend" | "publish";
}

export interface CodeActStep {
  readonly id: string;
  readonly tool: string;
  readonly goal: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly reads?: readonly string[];
  readonly writes: readonly string[];
}

export interface CodeActPlanInput {
  readonly id: string;
  readonly description: string;
  readonly tools: readonly CodeActToolContract[];
  readonly steps: readonly CodeActStep[];
  readonly requireDryRunForSideEffects?: boolean;
}

export interface CodeActIssue {
  readonly code:
    | "empty_plan_id"
    | "no_steps"
    | "duplicate_step_id"
    | "unknown_tool"
    | "missing_step_goal"
    | "missing_write_key"
    | "read_before_write"
    | "side_effect_without_dry_run";
  readonly message: string;
  readonly step_id?: string;
}

export interface CodeActProgram {
  readonly ok: boolean;
  readonly plan_id: string;
  readonly program_hash: string;
  readonly script: string;
  readonly issues: readonly CodeActIssue[];
  readonly required_tools: readonly string[];
  readonly state_keys_written: readonly string[];
}

export function compileCodeActProgram(input: CodeActPlanInput): CodeActProgram {
  const issues: CodeActIssue[] = [];
  const toolByName = new Map(input.tools.map((tool) => [tool.name, tool]));
  const seenSteps = new Set<string>();
  const writtenKeys = new Set<string>();
  const requiredTools = new Set<string>();

  if (input.id.trim().length === 0) {
    issues.push({ code: "empty_plan_id", message: "CodeAct plan id must be non-empty" });
  }
  if (input.steps.length === 0) {
    issues.push({ code: "no_steps", message: "CodeAct plan must contain at least one step" });
  }

  for (const step of input.steps) {
    if (seenSteps.has(step.id)) {
      issues.push({ code: "duplicate_step_id", message: `Duplicate step id ${step.id}`, step_id: step.id });
    }
    seenSteps.add(step.id);

    const tool = toolByName.get(step.tool);
    if (tool === undefined) {
      issues.push({ code: "unknown_tool", message: `Step ${step.id} references unknown tool ${step.tool}`, step_id: step.id });
    } else {
      requiredTools.add(tool.name);
      if (input.requireDryRunForSideEffects !== false && ["write", "spend", "publish"].includes(tool.sideEffect ?? "none") && !hasDryRunFlag(step.input)) {
        issues.push({
          code: "side_effect_without_dry_run",
          message: `Step ${step.id} uses side-effecting tool ${tool.name} without dry_run: true`,
          step_id: step.id,
        });
      }
    }

    if (step.goal.trim().length === 0) {
      issues.push({ code: "missing_step_goal", message: `Step ${step.id} must declare a goal`, step_id: step.id });
    }
    if (step.writes.length === 0) {
      issues.push({ code: "missing_write_key", message: `Step ${step.id} must declare at least one state key it writes`, step_id: step.id });
    }

    for (const key of step.reads ?? []) {
      if (!writtenKeys.has(key)) {
        issues.push({ code: "read_before_write", message: `Step ${step.id} reads ${key} before any prior step writes it`, step_id: step.id });
      }
    }
    for (const key of step.writes) writtenKeys.add(key);
  }

  const script = renderProgram(input);
  return {
    ok: issues.length === 0,
    plan_id: input.id,
    program_hash: createHash("sha256").update(script).digest("hex"),
    script,
    issues,
    required_tools: [...requiredTools].sort(),
    state_keys_written: [...writtenKeys].sort(),
  };
}

export function formatCodeActProgram(program: CodeActProgram): string {
  const lines = [
    `CodeAct plan ${program.plan_id}: ${program.ok ? "ready" : "blocked"}`,
    `program_hash: ${program.program_hash}`,
    `required_tools: ${program.required_tools.join(", ") || "none"}`,
    `state_keys_written: ${program.state_keys_written.join(", ") || "none"}`,
  ];
  if (program.issues.length > 0) {
    lines.push("issues:");
    for (const issue of program.issues) {
      lines.push(`- ${issue.code}${issue.step_id ? `/${issue.step_id}` : ""}: ${issue.message}`);
    }
  }
  return lines.join("\n");
}

function hasDryRunFlag(input: Readonly<Record<string, unknown>>): boolean {
  return input.dry_run === true || input.dryRun === true;
}

function renderProgram(input: CodeActPlanInput): string {
  const lines = [
    `// CodeAct program: ${input.id}`,
    `// ${input.description}`,
    "export async function runCodeAct(tools, initialState = {}) {",
    "  const state = { ...initialState };",
    "  const receipts = [];",
  ];

  for (const step of input.steps) {
    lines.push(`  // ${step.id}: ${step.goal}`);
    lines.push(`  const ${safeIdentifier(step.id)}Result = await tools[${JSON.stringify(step.tool)}](${JSON.stringify(step.input)});`);
    lines.push(`  receipts.push({ step_id: ${JSON.stringify(step.id)}, tool: ${JSON.stringify(step.tool)}, ok: ${safeIdentifier(step.id)}Result?.ok !== false });`);
    for (const key of step.writes) {
      lines.push(`  state[${JSON.stringify(key)}] = ${safeIdentifier(step.id)}Result;`);
    }
  }

  lines.push("  return { state, receipts };");
  lines.push("}");
  return lines.join("\n");
}

function safeIdentifier(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_$]/g, "_");
  return /^[a-zA-Z_$]/.test(cleaned) ? cleaned : `step_${cleaned}`;
}
