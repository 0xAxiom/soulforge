/**
 * memory/retention-plan — deterministic pruning planner for local-first memory.
 *
 * This is side-effect free: it never deletes records. Callers pass lightweight
 * memory/session records and receive a replayable keep/delete/archive plan with
 * stable reason codes so retention can be reviewed before mutation.
 */

export type RetentionAction = "keep" | "archive" | "delete";
export type RetentionReasonCode =
  | "pinned"
  | "within_ttl"
  | "expired_ttl"
  | "protected_tag"
  | "archive_tag"
  | "delete_tag"
  | "importance_floor"
  | "low_importance_stale"
  | "max_records_overflow";

export interface RetentionRecord {
  readonly id: string;
  readonly namespace?: string | undefined;
  readonly createdAt?: string | number | Date | undefined;
  readonly updatedAt?: string | number | Date | undefined;
  readonly expiresAt?: string | number | Date | null | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly importance?: number | undefined;
  readonly pinned?: boolean | undefined;
}

export interface RetentionPolicy {
  readonly now?: string | number | Date | undefined;
  readonly defaultTtlMs?: number | undefined;
  readonly archiveAfterMs?: number | undefined;
  readonly lowImportanceThreshold?: number | undefined;
  readonly maxRecords?: number | undefined;
  readonly protectedTags?: readonly string[] | undefined;
  readonly archiveTags?: readonly string[] | undefined;
  readonly deleteTags?: readonly string[] | undefined;
}

export interface RetentionDecision<T extends RetentionRecord = RetentionRecord> {
  readonly record: T;
  readonly action: RetentionAction;
  readonly reason_codes: readonly RetentionReasonCode[];
  readonly age_ms: number | null;
  readonly expired: boolean;
  readonly rank: number;
}

export interface RetentionPlan<T extends RetentionRecord = RetentionRecord> {
  readonly generated_at: string;
  readonly total_records: number;
  readonly keep_count: number;
  readonly archive_count: number;
  readonly delete_count: number;
  readonly decisions: readonly RetentionDecision<T>[];
  readonly receipt: {
    readonly receipt_type: "memory_retention_plan";
    readonly policy_hash: string;
    readonly action_counts: Record<RetentionAction, number>;
  };
}

export function planMemoryRetention<T extends RetentionRecord>(
  records: readonly T[],
  policy: RetentionPolicy = {}
): RetentionPlan<T> {
  const nowMs = toMs(policy.now) ?? Date.now();
  const baseDecisions = records.map((record, index) => decideRetention(record, policy, nowMs, index));
  const withOverflow = applyMaxRecords(baseDecisions, policy.maxRecords);
  const decisions = [...withOverflow].sort((a, b) => actionOrder(a.action) - actionOrder(b.action) || a.rank - b.rank || a.record.id.localeCompare(b.record.id));
  const actionCounts = countActions(decisions);
  return {
    generated_at: new Date(nowMs).toISOString(),
    total_records: records.length,
    keep_count: actionCounts.keep,
    archive_count: actionCounts.archive,
    delete_count: actionCounts.delete,
    decisions,
    receipt: {
      receipt_type: "memory_retention_plan",
      policy_hash: stableHash(normalizePolicy(policy, nowMs)),
      action_counts: actionCounts,
    },
  };
}

export function formatRetentionPlan(plan: RetentionPlan, title = "memory retention plan"): string {
  const lines = [`${title}: keep=${String(plan.keep_count)} archive=${String(plan.archive_count)} delete=${String(plan.delete_count)}`];
  for (const decision of plan.decisions) {
    const scope = decision.record.namespace ? `${decision.record.namespace}/${decision.record.id}` : decision.record.id;
    lines.push(`- ${decision.action} ${scope} (${decision.reason_codes.join(",")})`);
  }
  return lines.join("\n");
}

function decideRetention<T extends RetentionRecord>(record: T, policy: RetentionPolicy, nowMs: number, index: number): RetentionDecision<T> {
  const tags = new Set(record.tags ?? []);
  const updatedMs = toMs(record.updatedAt) ?? toMs(record.createdAt);
  const ageMs = updatedMs === undefined ? null : Math.max(0, nowMs - updatedMs);
  const expiresMs = toMs(record.expiresAt);
  const expiredByExplicitTtl = expiresMs !== undefined && expiresMs <= nowMs;
  const expiredByDefaultTtl = policy.defaultTtlMs !== undefined && ageMs !== null && ageMs > policy.defaultTtlMs;
  const expired = expiredByExplicitTtl || expiredByDefaultTtl;
  const protectedTag = intersects(tags, policy.protectedTags ?? []);
  const archiveTag = intersects(tags, policy.archiveTags ?? []);
  const deleteTag = intersects(tags, policy.deleteTags ?? []);
  const lowImportance = record.importance !== undefined && policy.lowImportanceThreshold !== undefined && record.importance < policy.lowImportanceThreshold;
  const staleEnoughToArchive = policy.archiveAfterMs !== undefined && ageMs !== null && ageMs > policy.archiveAfterMs;
  const reasonCodes: RetentionReasonCode[] = [];

  if (record.pinned === true) reasonCodes.push("pinned");
  if (protectedTag) reasonCodes.push("protected_tag");
  if (archiveTag) reasonCodes.push("archive_tag");
  if (deleteTag) reasonCodes.push("delete_tag");
  if (expired) reasonCodes.push("expired_ttl");
  if (!expired && policy.defaultTtlMs !== undefined) reasonCodes.push("within_ttl");
  if (lowImportance && staleEnoughToArchive) reasonCodes.push("low_importance_stale");
  if (!lowImportance && record.importance !== undefined && policy.lowImportanceThreshold !== undefined) reasonCodes.push("importance_floor");

  let action: RetentionAction = "keep";
  if (record.pinned === true || protectedTag) {
    action = "keep";
  } else if (deleteTag || expired) {
    action = "delete";
  } else if (archiveTag || (lowImportance && staleEnoughToArchive)) {
    action = "archive";
  }
  if (reasonCodes.length === 0) reasonCodes.push("within_ttl");
  return { record, action, reason_codes: reasonCodes, age_ms: ageMs, expired, rank: index };
}

function applyMaxRecords<T extends RetentionRecord>(decisions: readonly RetentionDecision<T>[], maxRecords: number | undefined): readonly RetentionDecision<T>[] {
  if (maxRecords === undefined || maxRecords < 0) return decisions;
  const keepers = decisions.filter((decision) => decision.action === "keep");
  if (keepers.length <= maxRecords) return decisions;
  const sortedKeepers = [...keepers].sort((a, b) => retentionPriority(b) - retentionPriority(a) || b.rank - a.rank);
  const overflow = new Set(sortedKeepers.slice(maxRecords).map((decision) => decision.record.id));
  return decisions.map((decision) => overflow.has(decision.record.id)
    ? { ...decision, action: "archive" as const, reason_codes: uniqueReasonCodes([...decision.reason_codes, "max_records_overflow"]) }
    : decision);
}

function retentionPriority(decision: RetentionDecision): number {
  const importance = decision.record.importance ?? 0.5;
  const recency = decision.age_ms === null ? 0 : 1 / (1 + decision.age_ms / 86_400_000);
  const pinned = decision.record.pinned === true ? 10 : 0;
  return pinned + importance + recency;
}

function countActions(decisions: readonly RetentionDecision[]): Record<RetentionAction, number> {
  return {
    keep: decisions.filter((decision) => decision.action === "keep").length,
    archive: decisions.filter((decision) => decision.action === "archive").length,
    delete: decisions.filter((decision) => decision.action === "delete").length,
  };
}

function actionOrder(action: RetentionAction): number {
  return { keep: 0, archive: 1, delete: 2 }[action];
}

function toMs(value: string | number | Date | null | undefined): number | undefined {
  if (value == null) return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.getTime();
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function intersects(tags: Set<string>, expected: readonly string[]): boolean {
  return expected.some((tag) => tags.has(tag));
}

function uniqueReasonCodes(values: readonly RetentionReasonCode[]): readonly RetentionReasonCode[] {
  return [...new Set(values)];
}

function normalizePolicy(policy: RetentionPolicy, nowMs: number): Record<string, unknown> {
  return {
    now: new Date(nowMs).toISOString(),
    defaultTtlMs: policy.defaultTtlMs ?? null,
    archiveAfterMs: policy.archiveAfterMs ?? null,
    lowImportanceThreshold: policy.lowImportanceThreshold ?? null,
    maxRecords: policy.maxRecords ?? null,
    protectedTags: [...(policy.protectedTags ?? [])].sort(),
    archiveTags: [...(policy.archiveTags ?? [])].sort(),
    deleteTags: [...(policy.deleteTags ?? [])].sort(),
  };
}

function stableHash(value: unknown): string {
  const text = JSON.stringify(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a:${(hash >>> 0).toString(16).padStart(8, "0")}`;
}
