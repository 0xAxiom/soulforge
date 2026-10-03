/**
 * tools/response-finalizer — pre-response side-effect completion guard.
 *
 * Serverless runtimes do not promise that background work survives after the
 * response returns. This primitive makes required side effects explicit and
 * blocks response finalization until their receipts are present, successful,
 * fresh, and replayable.
 */

import { createHash, randomUUID } from "node:crypto";

export type EffectKind =
  | "memory_write"
  | "observability_emit"
  | "payment_receipt"
  | "webhook_dispatch"
  | "custom";

export type EffectStatus = "pending" | "completed" | "failed" | "skipped";

export interface ExpectedEffect {
  readonly key: string;
  readonly kind: EffectKind;
  readonly required?: boolean;
  readonly maxAgeMs?: number;
}

export interface EffectReceipt {
  readonly key: string;
  readonly status: EffectStatus;
  readonly completedAt?: string;
  readonly receiptId?: string;
  readonly error?: string;
}

export interface FinalizerInput {
  readonly expected: readonly ExpectedEffect[];
  readonly receipts: readonly EffectReceipt[];
  readonly now?: string;
  readonly responseLabel?: string;
}

export type FinalizerIssueCode =
  | "empty_expected_key"
  | "duplicate_expected_key"
  | "duplicate_receipt_key"
  | "invalid_max_age"
  | "missing_required_effect"
  | "required_effect_pending"
  | "required_effect_failed"
  | "required_effect_skipped"
  | "required_effect_stale"
  | "completed_without_timestamp"
  | "invalid_completed_at"
  | "orphan_receipt";

export interface FinalizerIssue {
  readonly code: FinalizerIssueCode;
  readonly key: string;
  readonly message: string;
  readonly blocking: boolean;
}

export interface ResponseFinalizationReport {
  readonly ok: boolean;
  readonly allowedToRespond: boolean;
  readonly responseLabel: string;
  readonly completed: readonly string[];
  readonly missing: readonly string[];
  readonly failed: readonly string[];
  readonly stale: readonly string[];
  readonly pending: readonly string[];
  readonly skipped: readonly string[];
  readonly optionalMissing: readonly string[];
  readonly issues: readonly FinalizerIssue[];
  readonly receipt: {
    readonly id: string;
    readonly kind: "response_finalization";
    readonly expectedHash: string;
    readonly receiptHash: string;
    readonly checkedAt: string;
    readonly requiredCount: number;
    readonly completedRequiredCount: number;
  };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, entryValue]) => `${JSON.stringify(key)}:${stableJson(entryValue)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

function required(effect: ExpectedEffect): boolean {
  return effect.required ?? true;
}

function addIssue(issues: FinalizerIssue[], code: FinalizerIssueCode, key: string, message: string, blocking = true): void {
  issues.push({ code, key, message, blocking });
}

/**
 * Decide whether an endpoint/agent may return a response without dropping
 * required side effects. Pure and deterministic for a supplied `now` value.
 */
export function finalizeResponse(input: FinalizerInput): ResponseFinalizationReport {
  const checkedAt = input.now ?? new Date().toISOString();
  const checkedAtMs = Date.parse(checkedAt);
  const responseLabel = input.responseLabel ?? "response";
  const issues: FinalizerIssue[] = [];
  const expectedByKey = new Map<string, ExpectedEffect>();
  const receiptsByKey = new Map<string, EffectReceipt>();

  for (const effect of input.expected) {
    const key = effect.key.trim();
    if (key.length === 0) {
      addIssue(issues, "empty_expected_key", effect.key, "Expected effect key must not be empty.");
      continue;
    }
    if (expectedByKey.has(key)) {
      addIssue(issues, "duplicate_expected_key", key, `Expected effect ${key} is declared more than once.`);
    }
    if (effect.maxAgeMs !== undefined && (!Number.isFinite(effect.maxAgeMs) || effect.maxAgeMs <= 0)) {
      addIssue(issues, "invalid_max_age", key, `Effect ${key} has invalid maxAgeMs ${String(effect.maxAgeMs)}.`);
    }
    expectedByKey.set(key, { ...effect, key });
  }

  for (const receipt of input.receipts) {
    const key = receipt.key.trim();
    if (receiptsByKey.has(key)) {
      addIssue(issues, "duplicate_receipt_key", key, `Receipt ${key} appears more than once.`);
    }
    receiptsByKey.set(key, { ...receipt, key });
  }

  for (const receipt of receiptsByKey.values()) {
    if (!expectedByKey.has(receipt.key)) {
      addIssue(issues, "orphan_receipt", receipt.key, `Receipt ${receipt.key} has no matching expected effect.`, false);
    }
  }

  const completed: string[] = [];
  const missing: string[] = [];
  const failed: string[] = [];
  const stale: string[] = [];
  const pending: string[] = [];
  const skipped: string[] = [];
  const optionalMissing: string[] = [];

  for (const effect of expectedByKey.values()) {
    const receipt = receiptsByKey.get(effect.key);
    const isRequired = required(effect);

    if (receipt === undefined) {
      if (isRequired) {
        missing.push(effect.key);
        addIssue(issues, "missing_required_effect", effect.key, `Required ${effect.kind} effect ${effect.key} has no receipt.`);
      } else {
        optionalMissing.push(effect.key);
      }
      continue;
    }

    if (receipt.status === "pending") {
      pending.push(effect.key);
      if (isRequired) addIssue(issues, "required_effect_pending", effect.key, `Required effect ${effect.key} is still pending.`);
      continue;
    }
    if (receipt.status === "failed") {
      failed.push(effect.key);
      if (isRequired) addIssue(issues, "required_effect_failed", effect.key, receipt.error ?? `Required effect ${effect.key} failed.`);
      continue;
    }
    if (receipt.status === "skipped") {
      skipped.push(effect.key);
      if (isRequired) addIssue(issues, "required_effect_skipped", effect.key, `Required effect ${effect.key} was skipped.`);
      continue;
    }

    if (receipt.completedAt === undefined) {
      addIssue(issues, "completed_without_timestamp", effect.key, `Completed effect ${effect.key} lacks completedAt timestamp.`);
      continue;
    }
    const completedAtMs = Date.parse(receipt.completedAt);
    if (!Number.isFinite(completedAtMs) || Number.isNaN(completedAtMs)) {
      addIssue(issues, "invalid_completed_at", effect.key, `Effect ${effect.key} has invalid completedAt timestamp.`);
      continue;
    }
    if (effect.maxAgeMs !== undefined && Number.isFinite(checkedAtMs) && checkedAtMs - completedAtMs > effect.maxAgeMs) {
      stale.push(effect.key);
      if (isRequired) addIssue(issues, "required_effect_stale", effect.key, `Required effect ${effect.key} receipt is older than ${String(effect.maxAgeMs)}ms.`);
      continue;
    }
    completed.push(effect.key);
  }

  const blockingIssues = issues.filter((issue) => issue.blocking);
  const requiredCount = Array.from(expectedByKey.values()).filter(required).length;
  const completedRequiredCount = completed.filter((key) => required(expectedByKey.get(key) as ExpectedEffect)).length;

  return {
    ok: blockingIssues.length === 0,
    allowedToRespond: blockingIssues.length === 0,
    responseLabel,
    completed,
    missing,
    failed,
    stale,
    pending,
    skipped,
    optionalMissing,
    issues,
    receipt: {
      id: randomUUID(),
      kind: "response_finalization",
      expectedHash: sha256(input.expected),
      receiptHash: sha256(input.receipts),
      checkedAt,
      requiredCount,
      completedRequiredCount,
    },
  };
}

export function assertCanRespond(input: FinalizerInput): ResponseFinalizationReport {
  const report = finalizeResponse(input);
  if (!report.allowedToRespond) {
    const reasons = report.issues.filter((issue) => issue.blocking).map((issue) => `${issue.code}:${issue.key}`).join(", ");
    throw new Error(`Response finalization blocked for ${report.responseLabel}: ${reasons}`);
  }
  return report;
}
