import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const WebhookSignatureAlgorithmSchema = z.enum(["sha256"]);
export type WebhookSignatureAlgorithm = z.infer<typeof WebhookSignatureAlgorithmSchema>;

export const WebhookVerificationErrorCodeSchema = z.enum([
  "missing-secret",
  "missing-signature",
  "malformed-signature",
  "unsupported-algorithm",
  "invalid-timestamp",
  "timestamp-outside-window",
  "signature-mismatch",
  "invalid-payload"
]);
export type WebhookVerificationErrorCode = z.infer<typeof WebhookVerificationErrorCodeSchema>;

export const WebhookVerificationReceiptSchema = z.object({
  provider: z.string().min(1),
  event_id: z.string().min(1),
  event_type: z.string().min(1),
  received_at: z.string().datetime(),
  timestamp: z.number().int().positive().optional(),
  signature_algorithm: WebhookSignatureAlgorithmSchema,
  payload_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  replay_window_seconds: z.number().int().positive(),
});
export type WebhookVerificationReceipt = z.infer<typeof WebhookVerificationReceiptSchema>;

export const WebhookEventEnvelopeSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.unknown(),
  created_at: z.string().datetime().optional(),
});
export type WebhookEventEnvelope = z.infer<typeof WebhookEventEnvelopeSchema>;

export interface VerifyWebhookRequestInput {
  /** Raw, unparsed request body. Never verify a reserialized JSON object. */
  rawBody: string | Buffer;
  /** Request headers. Header names are matched case-insensitively. */
  headers: Headers | Record<string, string | string[] | undefined>;
  /** Shared secret. Empty secrets fail closed. */
  secret: string;
  /** Provider name written to the verification receipt. */
  provider?: string;
  /** Seconds of timestamp skew allowed for replay defense. Default: 300. */
  toleranceSeconds?: number;
  /** Override current time for deterministic tests. */
  now?: Date;
}

export type VerifyWebhookRequestResult =
  | { ok: true; event: WebhookEventEnvelope; receipt: WebhookVerificationReceipt }
  | { ok: false; code: WebhookVerificationErrorCode; message: string };

interface ParsedSignatureHeader {
  timestamp?: number | undefined;
  algorithm: WebhookSignatureAlgorithm;
  signature: string;
  signedPayload: Buffer;
}

function headerValue(headers: VerifyWebhookRequestInput["headers"], name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    if (Array.isArray(value)) return value[0];
    return value;
  }
  return undefined;
}

function sha256Hex(body: Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}

function hmacSha256(secret: string, payload: Buffer): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

function safeHexEqual(leftHex: string, rightHex: string): boolean {
  if (!/^[a-fA-F0-9]+$/.test(leftHex) || !/^[a-fA-F0-9]+$/.test(rightHex)) return false;
  const left = Buffer.from(leftHex, "hex");
  const right = Buffer.from(rightHex, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

function parseSoulForgeSignature(rawHeader: string, rawBody: Buffer): ParsedSignatureHeader | undefined {
  const fields = new Map<string, string>();
  for (const part of rawHeader.split(",")) {
    const [key, ...valueParts] = part.trim().split("=");
    if (key !== undefined && valueParts.length > 0) fields.set(key, valueParts.join("="));
  }

  const timestampRaw = fields.get("t");
  const signature = fields.get("v1");
  if (!timestampRaw || !signature) return undefined;

  const timestamp = Number(timestampRaw);
  if (!Number.isInteger(timestamp) || timestamp <= 0) {
    return { timestamp: undefined, algorithm: "sha256", signature, signedPayload: rawBody };
  }

  return {
    timestamp,
    algorithm: "sha256",
    signature,
    signedPayload: Buffer.concat([Buffer.from(String(timestamp)), Buffer.from("."), rawBody]),
  };
}

function parseHubSignature(rawHeader: string, rawBody: Buffer): ParsedSignatureHeader | undefined {
  const [algorithm, signature] = rawHeader.split("=");
  if (algorithm !== "sha256" || !signature) return undefined;
  return { algorithm, signature, signedPayload: rawBody };
}

function parseSignature(headers: VerifyWebhookRequestInput["headers"], rawBody: Buffer): ParsedSignatureHeader | undefined {
  const soulforgeHeader = headerValue(headers, "x-soulforge-signature");
  if (soulforgeHeader) return parseSoulForgeSignature(soulforgeHeader, rawBody);

  const hubHeader = headerValue(headers, "x-hub-signature-256");
  if (hubHeader) return parseHubSignature(hubHeader, rawBody);

  return undefined;
}

/**
 * Verify an HMAC-signed webhook and parse its event envelope.
 *
 * Supported signatures:
 * - `x-soulforge-signature: t=<unix>,v1=<hmac_sha256(t.rawBody)>` with replay-window enforcement
 * - `x-hub-signature-256: sha256=<hmac_sha256(rawBody)>` for GitHub-style senders
 */
export function verifyWebhookRequest(input: VerifyWebhookRequestInput): VerifyWebhookRequestResult {
  const secret = input.secret.trim();
  if (secret.length === 0) {
    return { ok: false, code: "missing-secret", message: "Webhook secret is required" };
  }

  const rawBody = Buffer.isBuffer(input.rawBody) ? input.rawBody : Buffer.from(input.rawBody);
  const parsed = parseSignature(input.headers, rawBody);
  if (!parsed) {
    return { ok: false, code: "missing-signature", message: "Missing supported webhook signature header" };
  }
  if (parsed.timestamp === undefined && headerValue(input.headers, "x-soulforge-signature")) {
    return { ok: false, code: "invalid-timestamp", message: "SoulForge signature timestamp must be a positive integer" };
  }

  const expected = hmacSha256(secret, parsed.signedPayload);
  if (!safeHexEqual(expected, parsed.signature)) {
    return { ok: false, code: "signature-mismatch", message: "Webhook signature did not match request body" };
  }

  const toleranceSeconds = input.toleranceSeconds ?? 300;
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (parsed.timestamp !== undefined && Math.abs(nowSeconds - parsed.timestamp) > toleranceSeconds) {
    return {
      ok: false,
      code: "timestamp-outside-window",
      message: `Webhook timestamp outside ${toleranceSeconds}s replay window`,
    };
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return { ok: false, code: "invalid-payload", message: "Webhook payload must be valid JSON" };
  }

  const event = WebhookEventEnvelopeSchema.safeParse(decoded);
  if (!event.success) {
    return { ok: false, code: "invalid-payload", message: "Webhook payload does not match event envelope" };
  }

  const receipt = WebhookVerificationReceiptSchema.parse({
    provider: input.provider ?? "webhook",
    event_id: event.data.id,
    event_type: event.data.type,
    received_at: (input.now ?? new Date()).toISOString(),
    timestamp: parsed.timestamp,
    signature_algorithm: parsed.algorithm,
    payload_sha256: sha256Hex(rawBody),
    replay_window_seconds: toleranceSeconds,
  });

  return { ok: true, event: event.data, receipt };
}

/** Build deterministic headers for local examples and tests. */
export function signWebhookBody(
  rawBody: string | Buffer,
  secret: string,
  timestamp: number = Math.floor(Date.now() / 1000)
): { "x-soulforge-signature": string } {
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody);
  const payload = Buffer.concat([Buffer.from(String(timestamp)), Buffer.from("."), body]);
  return { "x-soulforge-signature": `t=${timestamp},v1=${hmacSha256(secret, payload)}` };
}
