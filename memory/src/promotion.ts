import type { JsonValue } from "./types.js";

export type MemoryPromotionSignal =
  | "remember_requested"
  | "correction_received"
  | "session_completed"
  | "session_abandoned"
  | "state_block_near_limit"
  | "workflow_step_completed"
  | "long_horizon_pause";

export type MemoryPromotionActionType =
  | "long_term_put"
  | "long_term_delete"
  | "recall_add"
  | "summarize_in_place"
  | "session_save";

export type MemoryPromotionIssueCode =
  | "missing_key"
  | "missing_value"
  | "missing_session_id"
  | "missing_summary"
  | "missing_state_block"
  | "missing_workflow_id"
  | "missing_step_id"
  | "missing_state_snapshot";

export interface MemoryPromotionInput {
  readonly signal: MemoryPromotionSignal;
  readonly key?: string;
  readonly value?: JsonValue;
  readonly replacementValue?: JsonValue;
  readonly reason?: string;
  readonly tags?: readonly string[];
  readonly sessionId?: string;
  readonly traceId?: string;
  readonly turnId?: string;
  readonly sessionSummary?: string;
  readonly stateBlockLabel?: string;
  readonly stateBlockCharCount?: number;
  readonly stateBlockCharLimit?: number;
  readonly workflowId?: string;
  readonly stepId?: string;
  readonly stateSnapshot?: JsonValue;
}

export interface MemoryPromotionAction {
  readonly type: MemoryPromotionActionType;
  readonly key?: string | undefined;
  readonly value?: JsonValue | undefined;
  readonly tags: readonly string[];
  readonly reason: string;
  readonly trace_id?: string | undefined;
  readonly session_id?: string | undefined;
  readonly turn_id?: string | undefined;
}

export interface MemoryPromotionIssue {
  readonly code: MemoryPromotionIssueCode;
  readonly message: string;
}

export interface MemoryPromotionPlan {
  readonly ok: boolean;
  readonly signal: MemoryPromotionSignal;
  readonly actions: readonly MemoryPromotionAction[];
  readonly issues: readonly MemoryPromotionIssue[];
}

const DEFAULT_REASONS: Record<MemoryPromotionSignal, string> = {
  remember_requested: "User explicitly requested durable memory.",
  correction_received: "User corrected or revoked a remembered fact.",
  session_completed: "Session ended with a completed goal; promote summary to recall.",
  session_abandoned: "Session ended before completion; preserve an explicit commitment record.",
  state_block_near_limit: "In-context state block approached its declared capacity.",
  workflow_step_completed: "Deterministic workflow step completed and needs a replayable checkpoint.",
  long_horizon_pause: "Long-horizon agent paused mid-task and needs full-context resume."
};

export function planMemoryPromotion(input: MemoryPromotionInput): MemoryPromotionPlan {
  const base = actionBase(input);
  const issues: MemoryPromotionIssue[] = [];
  const actions: MemoryPromotionAction[] = [];

  switch (input.signal) {
    case "remember_requested": {
      requireKeyValue(input, issues);
      actions.push({ ...base, type: "long_term_put", key: input.key, value: input.value, tags: mergeTags(input.tags, ["memory", "profile"]) });
      break;
    }
    case "correction_received": {
      requireKey(input, issues);
      if (input.replacementValue === undefined) {
        actions.push({ ...base, type: "long_term_delete", key: input.key, tags: mergeTags(input.tags, ["memory", "correction"]) });
      } else {
        actions.push({ ...base, type: "long_term_put", key: input.key, value: input.replacementValue, tags: mergeTags(input.tags, ["memory", "correction"]) });
      }
      break;
    }
    case "session_completed": {
      requireSessionSummary(input, issues);
      actions.push({ ...base, type: "recall_add", key: recallKey(input), value: input.sessionSummary, tags: mergeTags(input.tags, ["session", "summary"]) });
      break;
    }
    case "session_abandoned": {
      requireSession(input, issues);
      actions.push({
        ...base,
        type: "long_term_put",
        key: input.key ?? `commitment:${input.sessionId ?? "unknown-session"}`,
        value: input.value ?? { session_id: input.sessionId ?? null, summary: input.sessionSummary ?? null, status: "open" },
        tags: mergeTags(input.tags, ["commitment", "session"])
      });
      break;
    }
    case "state_block_near_limit": {
      if (!input.stateBlockLabel?.trim()) pushIssue(issues, "missing_state_block", "state_block_near_limit requires stateBlockLabel.");
      actions.push({
        ...base,
        type: "summarize_in_place",
        key: input.stateBlockLabel ? `state-block:${input.stateBlockLabel}` : undefined,
        value: {
          label: input.stateBlockLabel ?? null,
          char_count: input.stateBlockCharCount ?? null,
          char_limit: input.stateBlockCharLimit ?? null
        },
        tags: mergeTags(input.tags, ["state-block", "compression"])
      });
      if (input.sessionSummary) {
        actions.push({ ...base, type: "recall_add", key: recallKey(input), value: input.sessionSummary, tags: mergeTags(input.tags, ["state-block", "pre-compression"]) });
      }
      break;
    }
    case "workflow_step_completed": {
      if (!input.workflowId?.trim()) pushIssue(issues, "missing_workflow_id", "workflow_step_completed requires workflowId.");
      if (!input.stepId?.trim()) pushIssue(issues, "missing_step_id", "workflow_step_completed requires stepId.");
      if (input.stateSnapshot === undefined) pushIssue(issues, "missing_state_snapshot", "workflow_step_completed requires stateSnapshot.");
      actions.push({
        ...base,
        type: "long_term_put",
        key: `checkpoint:${input.workflowId ?? "unknown-workflow"}:${input.stepId ?? "unknown-step"}`,
        value: input.stateSnapshot,
        tags: mergeTags(input.tags, ["checkpoint", "workflow"])
      });
      break;
    }
    case "long_horizon_pause": {
      requireSession(input, issues);
      if (input.stateSnapshot === undefined) pushIssue(issues, "missing_state_snapshot", "long_horizon_pause requires stateSnapshot.");
      actions.push({ ...base, type: "session_save", key: input.sessionId, value: input.stateSnapshot, tags: mergeTags(input.tags, ["session", "resume"]) });
      break;
    }
  }

  return { ok: issues.length === 0, signal: input.signal, actions: issues.length === 0 ? actions : [], issues };
}

export function formatMemoryPromotionPlan(plan: MemoryPromotionPlan): string {
  if (!plan.ok) {
    const issueText = plan.issues.map((issue) => `${issue.code}: ${issue.message}`).join("; ");
    return `memory promotion ${plan.signal}: blocked (${issueText})`;
  }
  const actionText = plan.actions.map((action) => `${action.type}${action.key ? `:${action.key}` : ""}`).join(", ");
  return `memory promotion ${plan.signal}: ${actionText}`;
}

function actionBase(input: MemoryPromotionInput): Omit<MemoryPromotionAction, "type" | "tags"> {
  return {
    reason: input.reason?.trim() || DEFAULT_REASONS[input.signal],
    ...(input.traceId ? { trace_id: input.traceId } : {}),
    ...(input.sessionId ? { session_id: input.sessionId } : {}),
    ...(input.turnId ? { turn_id: input.turnId } : {})
  };
}

function mergeTags(existing: readonly string[] | undefined, defaults: readonly string[]): string[] {
  return [...new Set([...(existing ?? []), ...defaults])].sort();
}

function recallKey(input: MemoryPromotionInput): string {
  return input.key ?? `recall:${input.sessionId ?? input.traceId ?? "unscoped"}`;
}

function requireKeyValue(input: MemoryPromotionInput, issues: MemoryPromotionIssue[]): void {
  requireKey(input, issues);
  if (input.value === undefined) pushIssue(issues, "missing_value", `${input.signal} requires value.`);
}

function requireKey(input: MemoryPromotionInput, issues: MemoryPromotionIssue[]): void {
  if (!input.key?.trim()) pushIssue(issues, "missing_key", `${input.signal} requires key.`);
}

function requireSession(input: MemoryPromotionInput, issues: MemoryPromotionIssue[]): void {
  if (!input.sessionId?.trim()) pushIssue(issues, "missing_session_id", `${input.signal} requires sessionId.`);
}

function requireSessionSummary(input: MemoryPromotionInput, issues: MemoryPromotionIssue[]): void {
  requireSession(input, issues);
  if (!input.sessionSummary?.trim()) pushIssue(issues, "missing_summary", `${input.signal} requires sessionSummary.`);
}

function pushIssue(issues: MemoryPromotionIssue[], code: MemoryPromotionIssueCode, message: string): void {
  issues.push({ code, message });
}
