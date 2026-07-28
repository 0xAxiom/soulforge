import { createHash } from "node:crypto";
import { z } from "zod";

export const RateLimitBoundaryErrorCodeSchema = z.enum([
  "missing-subject",
  "invalid-limit",
  "limited",
]);
export type RateLimitBoundaryErrorCode = z.infer<typeof RateLimitBoundaryErrorCodeSchema>;

export const RateLimitReceiptSchema = z.object({
  provider: z.literal("endpoint-rate-limit"),
  subject_id: z.string().min(1),
  subject_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  route: z.string().min(1),
  limit: z.number().int().positive(),
  window_ms: z.number().int().positive(),
  remaining: z.number().int().min(0),
  reset_at: z.iso.datetime(),
  checked_at: z.iso.datetime(),
  allowed: z.boolean(),
  trace_id: z.string().min(1).optional(),
});
export type RateLimitReceipt = z.infer<typeof RateLimitReceiptSchema>;

export interface RateLimitRecord {
  readonly subjectHash: string;
  readonly route: string;
  readonly count: number;
  readonly resetAtMs: number;
}

export interface RateLimitStore {
  get(bucketKey: string): RateLimitRecord | undefined;
  set(bucketKey: string, record: RateLimitRecord): void;
  delete(bucketKey: string): void;
}

export class MemoryRateLimitStore implements RateLimitStore {
  private readonly records = new Map<string, RateLimitRecord>();

  get(bucketKey: string): RateLimitRecord | undefined {
    return this.records.get(bucketKey);
  }

  set(bucketKey: string, record: RateLimitRecord): void {
    this.records.set(bucketKey, record);
  }

  delete(bucketKey: string): void {
    this.records.delete(bucketKey);
  }
}

export interface CheckRateLimitInput {
  /** Shared store. Use a persistent/remote store in production serverless deployments. */
  readonly store: RateLimitStore;
  /** Stable endpoint path or route id. */
  readonly route: string;
  /** Maximum requests allowed per subject during the window. */
  readonly limit: number;
  /** Window duration in milliseconds. */
  readonly windowMs: number;
  /** Authenticated principal id, API-key principal, wallet address, or other stable caller id. */
  readonly subjectId?: string;
  /** Fallback IP for anonymous/free routes. Prefer principal ids when auth exists. */
  readonly ip?: string;
  /** When true, do not fall back to anonymous buckets. Default: false. */
  readonly requireSubject?: boolean;
  /** Override current time for deterministic tests. */
  readonly now?: Date;
  /** Trace id copied into the receipt for observability joins. */
  readonly traceId?: string;
}

export type CheckRateLimitResult =
  | { readonly ok: true; readonly receipt: RateLimitReceipt; readonly headers: Record<string, string> }
  | { readonly ok: false; readonly code: RateLimitBoundaryErrorCode; readonly message: string; readonly status: number; readonly receipt?: RateLimitReceipt; readonly headers?: Record<string, string> };

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function stableSubject(input: CheckRateLimitInput): string | undefined {
  const subject = input.subjectId?.trim();
  if (subject !== undefined && subject.length > 0) return subject;
  if (input.requireSubject === true) return undefined;
  const ip = input.ip?.trim();
  if (ip !== undefined && ip.length > 0) return `ip:${ip}`;
  return undefined;
}

function bucketKey(route: string, subjectHash: string): string {
  return `${route}:${subjectHash}`;
}

function rateLimitHeaders(limit: number, remaining: number, resetAtMs: number, nowMs: number): Record<string, string> {
  const retrySeconds = Math.max(0, Math.ceil((resetAtMs - nowMs) / 1000));
  return {
    "RateLimit-Limit": String(limit),
    "RateLimit-Remaining": String(remaining),
    "RateLimit-Reset": String(Math.ceil(resetAtMs / 1000)),
    "Retry-After": String(retrySeconds),
  };
}

function buildReceipt(input: {
  readonly subjectId: string;
  readonly subjectHash: string;
  readonly route: string;
  readonly limit: number;
  readonly windowMs: number;
  readonly remaining: number;
  readonly resetAtMs: number;
  readonly now: Date;
  readonly allowed: boolean;
  readonly traceId?: string;
}): RateLimitReceipt {
  const receiptInput: {
    provider: "endpoint-rate-limit";
    subject_id: string;
    subject_sha256: string;
    route: string;
    limit: number;
    window_ms: number;
    remaining: number;
    reset_at: string;
    checked_at: string;
    allowed: boolean;
    trace_id?: string;
  } = {
    provider: "endpoint-rate-limit",
    subject_id: input.subjectId,
    subject_sha256: input.subjectHash,
    route: input.route,
    limit: input.limit,
    window_ms: input.windowMs,
    remaining: input.remaining,
    reset_at: new Date(input.resetAtMs).toISOString(),
    checked_at: input.now.toISOString(),
    allowed: input.allowed,
  };
  if (input.traceId !== undefined) receiptInput.trace_id = input.traceId;
  return RateLimitReceiptSchema.parse(receiptInput);
}

/**
 * Reserve one request against a fixed-window endpoint rate limit before business logic.
 *
 * This boundary is deterministic, side-effect free except for the caller-provided store,
 * and observability-safe: receipts carry a stable subject id plus SHA-256 bucket key,
 * never API keys or raw request bodies. Limited requests return HTTP 429-shaped data.
 */
export function checkRateLimit(input: CheckRateLimitInput): CheckRateLimitResult {
  if (!Number.isInteger(input.limit) || input.limit <= 0 || !Number.isInteger(input.windowMs) || input.windowMs <= 0) {
    return { ok: false, code: "invalid-limit", message: "Rate limit and windowMs must be positive integers", status: 500 };
  }

  const subjectId = stableSubject(input);
  if (subjectId === undefined) {
    return { ok: false, code: "missing-subject", message: "Rate limit subject is required before endpoint execution", status: 401 };
  }

  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const subjectHash = sha256(subjectId);
  const key = bucketKey(input.route, subjectHash);
  const current = input.store.get(key);
  const active = current !== undefined && current.resetAtMs > nowMs
    ? current
    : { subjectHash, route: input.route, count: 0, resetAtMs: nowMs + input.windowMs };

  const nextCount = active.count + 1;
  const allowed = nextCount <= input.limit;
  const countToStore = allowed ? nextCount : active.count;
  input.store.set(key, { subjectHash, route: input.route, count: countToStore, resetAtMs: active.resetAtMs });

  const remaining = Math.max(0, input.limit - countToStore);
  const headers = rateLimitHeaders(input.limit, remaining, active.resetAtMs, nowMs);
  const receiptInput: {
    subjectId: string;
    subjectHash: string;
    route: string;
    limit: number;
    windowMs: number;
    remaining: number;
    resetAtMs: number;
    now: Date;
    allowed: boolean;
    traceId?: string;
  } = {
    subjectId,
    subjectHash,
    route: input.route,
    limit: input.limit,
    windowMs: input.windowMs,
    remaining,
    resetAtMs: active.resetAtMs,
    now,
    allowed,
  };
  if (input.traceId !== undefined) receiptInput.traceId = input.traceId;
  const receipt = buildReceipt(receiptInput);

  if (!allowed) {
    return { ok: false, code: "limited", message: "Endpoint rate limit exceeded", status: 429, receipt, headers };
  }

  return { ok: true, receipt, headers };
}
