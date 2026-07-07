import type { LongTermMemoryEntry, LongTermMemoryStore, PutLongTermMemoryInput } from "./long-term.js";
import type { JsonValue, MemoryRecordProvenance } from "./types.js";

export type SelfEditMemoryAction = "long_term_put" | "long_term_delete";

export interface SelfEditMemoryPolicy {
  /** Namespaces this tool may mutate. Empty/undefined means all namespaces. */
  readonly allowedNamespaces?: readonly string[];
  /** Key prefixes this tool may mutate. Empty/undefined means all keys. */
  readonly allowedKeyPrefixes?: readonly string[];
  /** Tags that must be present on every put. */
  readonly requiredTags?: readonly string[];
}

export interface PutSelfEditMemoryInput<TValue extends JsonValue = JsonValue> {
  readonly action: "long_term_put";
  readonly namespace?: string;
  readonly key: string;
  readonly value: TValue;
  readonly tags?: readonly string[];
  readonly ttlMs?: number;
  readonly provenance?: Partial<MemoryRecordProvenance>;
  readonly reason: string;
  readonly traceId?: string;
  readonly sessionId?: string;
  readonly turnId?: string;
}

export interface DeleteSelfEditMemoryInput {
  readonly action: "long_term_delete";
  readonly namespace?: string;
  readonly key: string;
  readonly reason: string;
  readonly traceId?: string;
  readonly sessionId?: string;
  readonly turnId?: string;
}

export type SelfEditMemoryInput<TValue extends JsonValue = JsonValue> =
  | PutSelfEditMemoryInput<TValue>
  | DeleteSelfEditMemoryInput;

export interface SelfEditMemoryReceipt<TValue extends JsonValue = JsonValue> {
  readonly receipt_type: "self_edit_memory_receipt";
  readonly action: SelfEditMemoryAction;
  readonly ok: boolean;
  readonly namespace: string;
  readonly key: string;
  readonly reason: string;
  readonly trace_id: string | null;
  readonly session_id: string | null;
  readonly turn_id: string | null;
  readonly before: { readonly existed: boolean; readonly value: JsonValue | null };
  readonly after: { readonly existed: boolean; readonly value: TValue | null };
  readonly memory_id: string | null;
  readonly tags: readonly string[];
  readonly policy_warnings: readonly string[];
  readonly written_at: string;
}

export interface SelfEditMemoryToolOptions {
  readonly longTerm: Pick<LongTermMemoryStore, "get" | "put" | "delete">;
  readonly policy?: SelfEditMemoryPolicy;
  readonly now?: () => Date;
}

/**
 * Execute an explicit self-editing memory tool call.
 *
 * This turns agent memory mutation into a typed, replayable action with a receipt,
 * following the Letta/MemGPT pattern from research/2026-05-19-letta.md. Callers
 * should persist or emit the returned receipt through observability/eval just like
 * any other tool receipt.
 */
export function executeSelfEditMemoryTool<TValue extends JsonValue>(
  input: SelfEditMemoryInput<TValue>,
  options: SelfEditMemoryToolOptions
): SelfEditMemoryReceipt<TValue> {
  validateSelfEditInput(input);
  const namespace = input.namespace ?? "default";
  const warnings = validatePolicy(input, namespace, options.policy);
  const now = options.now?.() ?? new Date();
  const before = options.longTerm.get(input.key, namespace) as LongTermMemoryEntry<JsonValue> | null;

  if (input.action === "long_term_delete") {
    const deleted = options.longTerm.delete(input.key, namespace);
    return {
      receipt_type: "self_edit_memory_receipt",
      action: input.action,
      ok: deleted,
      namespace,
      key: input.key,
      reason: input.reason.trim(),
      trace_id: input.traceId ?? null,
      session_id: input.sessionId ?? null,
      turn_id: input.turnId ?? null,
      before: { existed: before !== null, value: before?.value ?? null },
      after: { existed: false, value: null },
      memory_id: before?.id ?? null,
      tags: before?.tags ?? [],
      policy_warnings: warnings,
      written_at: now.toISOString()
    };
  }

  const putInput: PutLongTermMemoryInput<TValue> = {
    namespace,
    key: input.key,
    value: input.value,
    ...(input.tags === undefined ? {} : { tags: input.tags }),
    ...(input.ttlMs === undefined ? {} : { ttlMs: input.ttlMs }),
    ...(input.provenance === undefined ? {} : { provenance: input.provenance })
  };
  const entry = options.longTerm.put(putInput);
  return {
    receipt_type: "self_edit_memory_receipt",
    action: input.action,
    ok: true,
    namespace,
    key: input.key,
    reason: input.reason.trim(),
    trace_id: input.traceId ?? null,
    session_id: input.sessionId ?? null,
    turn_id: input.turnId ?? null,
    before: { existed: before !== null, value: before?.value ?? null },
    after: { existed: true, value: entry.value },
    memory_id: entry.id,
    tags: entry.tags,
    policy_warnings: warnings,
    written_at: now.toISOString()
  };
}

function validateSelfEditInput(input: SelfEditMemoryInput): void {
  if (input.action !== "long_term_put" && input.action !== "long_term_delete") {
    throw new Error(`Unsupported self-edit memory action: ${(input as { action?: unknown }).action}`);
  }
  if (input.key.trim().length === 0) {
    throw new Error("Self-edit memory key is required");
  }
  if (!/^[a-z0-9][a-z0-9:._/-]{0,191}$/i.test(input.key)) {
    throw new Error("Self-edit memory key must be stable and URL-safe");
  }
  if (input.reason.trim().length < 8) {
    throw new Error("Self-edit memory calls require a reason of at least 8 characters");
  }
  if (input.action === "long_term_put") {
    assertJsonSerializable(input.value);
  }
}

function validatePolicy(
  input: SelfEditMemoryInput,
  namespace: string,
  policy: SelfEditMemoryPolicy | undefined
): string[] {
  const warnings: string[] = [];
  if (policy?.allowedNamespaces?.length && !policy.allowedNamespaces.includes(namespace)) {
    throw new Error(`Self-edit memory namespace "${namespace}" is not allowed`);
  }
  if (policy?.allowedKeyPrefixes?.length && !policy.allowedKeyPrefixes.some((prefix) => input.key.startsWith(prefix))) {
    throw new Error(`Self-edit memory key "${input.key}" does not match an allowed prefix`);
  }
  if (input.action === "long_term_put" && policy?.requiredTags?.length) {
    const tags = new Set(input.tags ?? []);
    for (const tag of policy.requiredTags) {
      if (!tags.has(tag)) warnings.push(`missing-required-tag:${tag}`);
    }
  }
  return warnings;
}

function assertJsonSerializable(value: JsonValue): void {
  const encoded = JSON.stringify(value);
  if (encoded === undefined) throw new Error("Self-edit memory value must be JSON-serializable");
  JSON.parse(encoded);
}
