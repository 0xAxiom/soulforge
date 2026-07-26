import { createHash } from "node:crypto";
import { z } from "zod";

export const IdempotencyStatusSchema = z.enum(["in_progress", "completed"]);
export type IdempotencyStatus = z.infer<typeof IdempotencyStatusSchema>;

export const IdempotencyBoundaryErrorCodeSchema = z.enum([
  "missing-key",
  "malformed-key",
  "conflicting-request",
  "in-progress",
  "expired-record",
  "missing-record",
]);
export type IdempotencyBoundaryErrorCode = z.infer<typeof IdempotencyBoundaryErrorCodeSchema>;

export const IdempotencyReceiptSchema = z.object({
  provider: z.literal("idempotency"),
  key_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  request_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  route: z.string().min(1),
  method: z.string().min(1),
  status: IdempotencyStatusSchema,
  action: z.enum(["execute", "replay", "commit"]),
  checked_at: z.iso.datetime(),
  expires_at: z.iso.datetime().optional(),
  trace_id: z.string().min(1).optional(),
});
export type IdempotencyReceipt = z.infer<typeof IdempotencyReceiptSchema>;

export interface IdempotencyRecord<TResponse = unknown> {
  keySha256: string;
  requestSha256: string;
  route: string;
  method: string;
  status: IdempotencyStatus;
  createdAt: string;
  expiresAt?: string | undefined;
  response?: TResponse | undefined;
  statusCode?: number | undefined;
  committedAt?: string | undefined;
  traceId?: string | undefined;
}

export interface IdempotencyStore<TResponse = unknown> {
  get(keySha256: string): IdempotencyRecord<TResponse> | undefined;
  set(record: IdempotencyRecord<TResponse>): void;
}

export class MemoryIdempotencyStore<TResponse = unknown> implements IdempotencyStore<TResponse> {
  private readonly records = new Map<string, IdempotencyRecord<TResponse>>();

  get(keySha256: string): IdempotencyRecord<TResponse> | undefined {
    return this.records.get(keySha256);
  }

  set(record: IdempotencyRecord<TResponse>): void {
    this.records.set(record.keySha256, record);
  }
}

export interface CheckIdempotencyInput<TResponse = unknown> {
  headers: Headers | Record<string, string | string[] | undefined>;
  method: string;
  route: string;
  body: unknown;
  store: IdempotencyStore<TResponse>;
  headerName?: string;
  now?: Date;
  ttlMs?: number;
  traceId?: string;
}

export type CheckIdempotencyResult<TResponse = unknown> =
  | { ok: true; action: "execute"; receipt: IdempotencyReceipt; record: IdempotencyRecord<TResponse> }
  | {
      ok: true;
      action: "replay";
      receipt: IdempotencyReceipt;
      record: IdempotencyRecord<TResponse>;
      response: TResponse;
      statusCode?: number | undefined;
    }
  | { ok: false; code: IdempotencyBoundaryErrorCode; message: string; status: number; receipt?: IdempotencyReceipt };

export interface CommitIdempotencyInput<TResponse = unknown> {
  store: IdempotencyStore<TResponse>;
  key: string;
  route: string;
  method: string;
  body: unknown;
  response: TResponse;
  statusCode?: number;
  now?: Date;
  ttlMs?: number;
  traceId?: string;
}

export type CommitIdempotencyResult<TResponse = unknown> =
  | { ok: true; receipt: IdempotencyReceipt; record: IdempotencyRecord<TResponse> }
  | { ok: false; code: IdempotencyBoundaryErrorCode; message: string; status: number; receipt?: IdempotencyReceipt };

function headerValue(headers: CheckIdempotencyInput["headers"], name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    if (Array.isArray(value)) return value[0];
    return value;
  }
  return undefined;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
}

export function requestFingerprint(input: { method: string; route: string; body: unknown }): string {
  return sha256(`${input.method.toUpperCase()} ${input.route}\n${stableStringify(input.body)}`);
}

export function idempotencyKeyDigest(key: string): string {
  return sha256(key);
}

function isExpired(record: IdempotencyRecord, now: Date): boolean {
  if (record.expiresAt === undefined) return false;
  return Date.parse(record.expiresAt) <= now.getTime();
}

function buildReceipt(input: {
  keySha256: string;
  requestSha256: string;
  route: string;
  method: string;
  status: IdempotencyStatus;
  action: "execute" | "replay" | "commit";
  now: Date;
  expiresAt?: string | undefined;
  traceId?: string | undefined;
}): IdempotencyReceipt {
  return IdempotencyReceiptSchema.parse({
    provider: "idempotency",
    key_sha256: input.keySha256,
    request_sha256: input.requestSha256,
    route: input.route,
    method: input.method.toUpperCase(),
    status: input.status,
    action: input.action,
    checked_at: input.now.toISOString(),
    expires_at: input.expiresAt,
    trace_id: input.traceId,
  });
}

function expiry(now: Date, ttlMs: number | undefined): string | undefined {
  if (ttlMs === undefined) return undefined;
  return new Date(now.getTime() + ttlMs).toISOString();
}

/**
 * Reserve or replay an idempotent endpoint request before downstream side effects.
 *
 * The plaintext Idempotency-Key is never returned. Existing completed records with
 * the same request fingerprint replay their stored response. Reused keys with a
 * different route/body fail closed as conflicts.
 */
export function checkIdempotency<TResponse = unknown>(
  input: CheckIdempotencyInput<TResponse>
): CheckIdempotencyResult<TResponse> {
  const now = input.now ?? new Date();
  const key = headerValue(input.headers, input.headerName ?? "idempotency-key")?.trim();
  if (key === undefined || key.length === 0) {
    return { ok: false, code: "missing-key", message: "Idempotency-Key header is required", status: 400 };
  }
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) {
    return { ok: false, code: "malformed-key", message: "Idempotency-Key must be 8-128 safe characters", status: 400 };
  }

  const keySha256 = idempotencyKeyDigest(key);
  const requestSha256 = requestFingerprint({ method: input.method, route: input.route, body: input.body });
  const existing = input.store.get(keySha256);

  if (existing !== undefined) {
    const receipt = buildReceipt({
      keySha256,
      requestSha256,
      route: input.route,
      method: input.method,
      status: existing.status,
      action: existing.status === "completed" ? "replay" : "execute",
      now,
      expiresAt: existing.expiresAt,
      traceId: input.traceId,
    });

    if (isExpired(existing, now)) {
      return { ok: false, code: "expired-record", message: "Idempotency record expired; use a new key", status: 409, receipt };
    }
    if (existing.requestSha256 !== requestSha256 || existing.route !== input.route || existing.method !== input.method.toUpperCase()) {
      return { ok: false, code: "conflicting-request", message: "Idempotency key was reused for a different request", status: 409, receipt };
    }
    if (existing.status === "in_progress") {
      return { ok: false, code: "in-progress", message: "Request with this idempotency key is still in progress", status: 409, receipt };
    }
    return { ok: true, action: "replay", receipt, record: existing, response: existing.response as TResponse, statusCode: existing.statusCode };
  }

  const record: IdempotencyRecord<TResponse> = {
    keySha256,
    requestSha256,
    route: input.route,
    method: input.method.toUpperCase(),
    status: "in_progress",
    createdAt: now.toISOString(),
    expiresAt: expiry(now, input.ttlMs),
    traceId: input.traceId,
  };
  input.store.set(record);
  const receipt = buildReceipt({
    keySha256,
    requestSha256,
    route: input.route,
    method: input.method,
    status: "in_progress",
    action: "execute",
    now,
    expiresAt: record.expiresAt,
    traceId: input.traceId,
  });
  return { ok: true, action: "execute", receipt, record };
}

export function commitIdempotency<TResponse = unknown>(
  input: CommitIdempotencyInput<TResponse>
): CommitIdempotencyResult<TResponse> {
  const now = input.now ?? new Date();
  const keySha256 = idempotencyKeyDigest(input.key);
  const requestSha256 = requestFingerprint({ method: input.method, route: input.route, body: input.body });
  const existing = input.store.get(keySha256);
  if (existing === undefined) {
    return { ok: false, code: "missing-record", message: "Cannot commit before reserving an idempotency record", status: 500 };
  }
  if (isExpired(existing, now)) {
    const receipt = buildReceipt({
      keySha256,
      requestSha256,
      route: input.route,
      method: input.method,
      status: existing.status,
      action: "commit",
      now,
      expiresAt: existing.expiresAt,
      traceId: input.traceId,
    });
    return { ok: false, code: "expired-record", message: "Cannot commit an expired idempotency record", status: 409, receipt };
  }
  if (existing.requestSha256 !== requestSha256 || existing.route !== input.route || existing.method !== input.method.toUpperCase()) {
    const receipt = buildReceipt({
      keySha256,
      requestSha256,
      route: input.route,
      method: input.method,
      status: existing.status,
      action: "commit",
      now,
      expiresAt: existing.expiresAt,
      traceId: input.traceId,
    });
    return { ok: false, code: "conflicting-request", message: "Commit request does not match reserved idempotency fingerprint", status: 409, receipt };
  }

  const committed: IdempotencyRecord<TResponse> = {
    ...existing,
    status: "completed",
    response: input.response,
    statusCode: input.statusCode,
    committedAt: now.toISOString(),
    expiresAt: existing.expiresAt ?? expiry(now, input.ttlMs),
    traceId: input.traceId ?? existing.traceId,
  };
  input.store.set(committed);
  const receipt = buildReceipt({
    keySha256,
    requestSha256,
    route: input.route,
    method: input.method,
    status: "completed",
    action: "commit",
    now,
    expiresAt: committed.expiresAt,
    traceId: committed.traceId,
  });
  return { ok: true, receipt, record: committed };
}
