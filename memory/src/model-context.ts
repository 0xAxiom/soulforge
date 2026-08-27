import type { JsonObject } from "./types.js";

export type AppMemoryMessageRole = "system" | "user" | "assistant" | "tool";

export interface AppMemoryMessage {
  readonly id: string;
  readonly role: AppMemoryMessageRole;
  readonly content: string;
  readonly created_at?: string;
  readonly metadata?: JsonObject;
  /** Keep this message even when it is older than higher-importance context. */
  readonly pinned?: boolean;
  /** Planner-facing salience, 0–1. Default 0.5. */
  readonly importance?: number;
}

export interface ModelContextMessage {
  readonly role: AppMemoryMessageRole;
  readonly content: string;
  readonly source_message_id: string;
}

export type ModelContextIssueCode =
  | "empty_message_id"
  | "empty_message_content"
  | "invalid_role"
  | "invalid_importance"
  | "invalid_max_chars"
  | "message_over_budget"
  | "budget_exhausted";

export interface ModelContextIssue {
  readonly code: ModelContextIssueCode;
  readonly message: string;
  readonly message_id?: string;
}

export interface ModelContextSkippedMessage {
  readonly id: string;
  readonly reason: "invalid" | "over_budget" | "budget_exhausted";
  readonly char_count: number;
}

export interface CompileModelContextOptions {
  /** Maximum content characters admitted to model context. Default 8000. */
  readonly maxChars?: number;
  /** Optional system prefix inserted before selected messages and counted against budget. */
  readonly systemPrefix?: string;
  /** Keep newest N valid messages before filling remaining budget by pinned/importance order. */
  readonly preserveRecentCount?: number;
  /** Include invalid-message issues without throwing. Defaults true; the compiler always excludes invalid messages. */
  readonly collectIssues?: boolean;
}

export interface ModelContextCompileReceipt {
  readonly schema_version: "model-context.v1";
  readonly ok: boolean;
  readonly messages: readonly ModelContextMessage[];
  readonly included_message_ids: readonly string[];
  readonly skipped_messages: readonly ModelContextSkippedMessage[];
  readonly total_app_messages: number;
  readonly total_model_messages: number;
  readonly app_char_count: number;
  readonly model_char_count: number;
  readonly compression_ratio: number;
  readonly issues: readonly ModelContextIssue[];
}

interface CandidateMessage {
  readonly message: AppMemoryMessage;
  readonly index: number;
  readonly content: string;
  readonly charCount: number;
  readonly importance: number;
  readonly pinned: boolean;
  readonly recent: boolean;
}

const VALID_ROLES = new Set<AppMemoryMessageRole>(["system", "user", "assistant", "tool"]);

export function compileModelContext(
  appMessages: readonly AppMemoryMessage[],
  options: CompileModelContextOptions = {}
): ModelContextCompileReceipt {
  const maxChars = options.maxChars ?? 8000;
  const collectIssues = options.collectIssues ?? true;
  const issues: ModelContextIssue[] = [];
  const skipped: ModelContextSkippedMessage[] = [];

  if (!Number.isInteger(maxChars) || maxChars <= 0) {
    return emptyReceipt(appMessages, [
      {
        code: "invalid_max_chars",
        message: "maxChars must be a positive integer."
      }
    ]);
  }

  const recentCount = options.preserveRecentCount ?? 4;
  const validRecentCount = Number.isInteger(recentCount) && recentCount > 0 ? recentCount : 0;
  const recentStart = Math.max(0, appMessages.length - validRecentCount);
  const candidates: CandidateMessage[] = [];
  let appCharCount = 0;

  appMessages.forEach((message, index) => {
    const content = normalizeContent(message.content);
    appCharCount += content.length;
    const messageIssues = validateMessage(message, content);
    if (messageIssues.length > 0) {
      if (collectIssues) issues.push(...messageIssues);
      skipped.push({ id: message.id || `index-${String(index)}`, reason: "invalid", char_count: content.length });
      return;
    }
    candidates.push({
      message,
      index,
      content,
      charCount: content.length,
      importance: message.importance ?? 0.5,
      pinned: message.pinned ?? false,
      recent: index >= recentStart
    });
  });

  let remaining = maxChars;
  const selected = new Set<string>();
  const orderedSelection: CandidateMessage[] = [];

  if (options.systemPrefix !== undefined && options.systemPrefix.trim().length > 0) {
    const prefix = options.systemPrefix.trim();
    if (prefix.length <= remaining) {
      const synthetic: AppMemoryMessage = { id: "system-prefix", role: "system", content: prefix, pinned: true, importance: 1 };
      orderedSelection.push({ message: synthetic, index: -1, content: prefix, charCount: prefix.length, importance: 1, pinned: true, recent: true });
      selected.add(synthetic.id);
      remaining -= prefix.length;
    } else {
      issues.push({ code: "message_over_budget", message: "systemPrefix exceeds maxChars.", message_id: "system-prefix" });
      skipped.push({ id: "system-prefix", reason: "over_budget", char_count: prefix.length });
    }
  }

  const pinnedCandidates = candidates.filter((candidate) => candidate.pinned).sort((a, b) => a.index - b.index);
  for (const candidate of pinnedCandidates) {
    if (selected.has(candidate.message.id)) continue;
    if (!trySelect(candidate, selected, orderedSelection, skipped, issues, remaining)) continue;
    remaining -= candidate.charCount;
  }

  const recentCandidates = candidates.filter((candidate) => candidate.recent).sort((a, b) => a.index - b.index);
  for (const candidate of recentCandidates) {
    if (selected.has(candidate.message.id)) continue;
    if (!trySelect(candidate, selected, orderedSelection, skipped, issues, remaining)) continue;
    remaining -= candidate.charCount;
  }

  const prioritized = candidates
    .filter((candidate) => !selected.has(candidate.message.id))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.importance - a.importance || b.index - a.index);

  for (const candidate of prioritized) {
    if (candidate.charCount > maxChars) {
      issues.push({ code: "message_over_budget", message: "Message exceeds the full model-context budget.", message_id: candidate.message.id });
      skipped.push({ id: candidate.message.id, reason: "over_budget", char_count: candidate.charCount });
      continue;
    }
    if (candidate.charCount > remaining) {
      issues.push({ code: "budget_exhausted", message: "Message skipped because model-context budget was exhausted.", message_id: candidate.message.id });
      skipped.push({ id: candidate.message.id, reason: "budget_exhausted", char_count: candidate.charCount });
      continue;
    }
    orderedSelection.push(candidate);
    selected.add(candidate.message.id);
    remaining -= candidate.charCount;
  }

  orderedSelection.sort((a, b) => a.index - b.index);
  const messages = orderedSelection.map((candidate) => ({
    role: candidate.message.role,
    content: candidate.content,
    source_message_id: candidate.message.id
  }));
  const modelCharCount = messages.reduce((sum, message) => sum + message.content.length, 0);

  return {
    schema_version: "model-context.v1",
    ok: !issues.some(isFatalIssue) && messages.length > 0,
    messages,
    included_message_ids: messages.map((message) => message.source_message_id),
    skipped_messages: skipped,
    total_app_messages: appMessages.length,
    total_model_messages: messages.length,
    app_char_count: appCharCount,
    model_char_count: modelCharCount,
    compression_ratio: appCharCount === 0 ? 1 : Number((modelCharCount / appCharCount).toFixed(4)),
    issues
  };
}

export function renderModelContext(messages: readonly ModelContextMessage[]): string {
  return messages
    .map((message) => `## ${message.role} (${message.source_message_id})\n${message.content}`)
    .join("\n\n");
}

function trySelect(
  candidate: CandidateMessage,
  selected: Set<string>,
  orderedSelection: CandidateMessage[],
  skipped: ModelContextSkippedMessage[],
  issues: ModelContextIssue[],
  remaining: number
): boolean {
  if (candidate.charCount > remaining) {
    selected.add(candidate.message.id);
    issues.push({ code: "budget_exhausted", message: "Message skipped because model-context budget was exhausted.", message_id: candidate.message.id });
    skipped.push({ id: candidate.message.id, reason: "budget_exhausted", char_count: candidate.charCount });
    return false;
  }
  orderedSelection.push(candidate);
  selected.add(candidate.message.id);
  return true;
}

function isFatalIssue(issue: ModelContextIssue): boolean {
  return issue.code === "empty_message_id" || issue.code === "empty_message_content" || issue.code === "invalid_role" || issue.code === "invalid_importance" || issue.code === "invalid_max_chars";
}

function validateMessage(message: AppMemoryMessage, content: string): ModelContextIssue[] {
  const issues: ModelContextIssue[] = [];
  if (message.id.trim().length === 0) {
    issues.push({ code: "empty_message_id", message: "App memory message id must be non-empty." });
  }
  if (!VALID_ROLES.has(message.role)) {
    issues.push({ code: "invalid_role", message: `Invalid model-context role: ${message.role}.`, message_id: message.id });
  }
  if (content.length === 0) {
    issues.push({ code: "empty_message_content", message: "App memory message content must be non-empty.", message_id: message.id });
  }
  if (message.importance !== undefined && (!Number.isFinite(message.importance) || message.importance < 0 || message.importance > 1)) {
    issues.push({ code: "invalid_importance", message: "Message importance must be between 0 and 1.", message_id: message.id });
  }
  return issues;
}

function normalizeContent(content: string): string {
  return content.trim().replace(/\s+\n/g, "\n");
}

function emptyReceipt(appMessages: readonly AppMemoryMessage[], issues: readonly ModelContextIssue[]): ModelContextCompileReceipt {
  const appCharCount = appMessages.reduce((sum, message) => sum + normalizeContent(message.content).length, 0);
  return {
    schema_version: "model-context.v1",
    ok: false,
    messages: [],
    included_message_ids: [],
    skipped_messages: [],
    total_app_messages: appMessages.length,
    total_model_messages: 0,
    app_char_count: appCharCount,
    model_char_count: 0,
    compression_ratio: 0,
    issues
  };
}
