import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const ApiKeyVerificationErrorCodeSchema = z.enum([
  "missing-key",
  "missing-credential",
  "malformed-authorization",
  "invalid-key",
]);
export type ApiKeyVerificationErrorCode = z.infer<typeof ApiKeyVerificationErrorCodeSchema>;

export const ApiKeyVerificationReceiptSchema = z.object({
  provider: z.literal("api-key"),
  principal_id: z.string().min(1),
  key_id: z.string().min(1),
  verified_at: z.iso.datetime(),
  credential_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  trace_id: z.string().min(1).optional(),
});
export type ApiKeyVerificationReceipt = z.infer<typeof ApiKeyVerificationReceiptSchema>;

export interface ApiKeyCredential {
  /** Stable id for this key, safe to log. */
  keyId: string;
  /** Caller/account/soul that owns this credential. */
  principalId: string;
  /** Plaintext key for local examples only. Prefer sha256 in production config. */
  key?: string;
  /** Hex SHA-256 digest of the key. */
  sha256?: string;
}

export interface VerifyApiKeyRequestInput {
  /** Request headers. Header names are matched case-insensitively. */
  headers: Headers | Record<string, string | string[] | undefined>;
  /** Accepted credentials. Empty lists fail closed. */
  credentials: ApiKeyCredential[];
  /** Optional header name when not using Authorization. Default: authorization. */
  headerName?: string;
  /** Expected auth scheme for Authorization. Default: Bearer. */
  scheme?: string;
  /** Override current time for deterministic tests. */
  now?: Date;
  /** Trace id copied into the receipt for observability joins. */
  traceId?: string;
}

export type VerifyApiKeyRequestResult =
  | { ok: true; credential: ApiKeyCredential; receipt: ApiKeyVerificationReceipt }
  | { ok: false; code: ApiKeyVerificationErrorCode; message: string };

function headerValue(headers: VerifyApiKeyRequestInput["headers"], name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    if (Array.isArray(value)) return value[0];
    return value;
  }
  return undefined;
}

export function sha256ApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey, "utf8").digest("hex");
}

function safeHexEqual(leftHex: string, rightHex: string): boolean {
  if (!/^[a-fA-F0-9]{64}$/.test(leftHex) || !/^[a-fA-F0-9]{64}$/.test(rightHex)) return false;
  const left = Buffer.from(leftHex, "hex");
  const right = Buffer.from(rightHex, "hex");
  return timingSafeEqual(left, right);
}

const malformedAuthorization = Symbol("malformed-authorization");
type PresentedKey = string | undefined | typeof malformedAuthorization;

function extractPresentedKey(input: VerifyApiKeyRequestInput): PresentedKey {
  const headerName = input.headerName ?? "authorization";
  const raw = headerValue(input.headers, headerName)?.trim();
  if (!raw) return undefined;

  if (headerName.toLowerCase() !== "authorization") return raw;

  const scheme = input.scheme ?? "Bearer";
  const [presentedScheme, ...tokenParts] = raw.split(/\s+/);
  if (presentedScheme === undefined || tokenParts.length !== 1) return malformedAuthorization;
  if (presentedScheme.toLowerCase() !== scheme.toLowerCase()) return malformedAuthorization;
  return tokenParts[0];
}

function credentialDigest(credential: ApiKeyCredential): string | undefined {
  if (credential.sha256 !== undefined) return credential.sha256.toLowerCase();
  if (credential.key !== undefined) return sha256ApiKey(credential.key);
  return undefined;
}

/**
 * Verify API-key endpoint access before any downstream tool execution.
 *
 * The verifier accepts an Authorization bearer token by default, or a custom
 * header such as `x-api-key`. It never returns the presented secret; successful
 * receipts include only key/principal ids and the presented key hash so they can
 * be written to observability safely.
 */
export function verifyApiKeyRequest(input: VerifyApiKeyRequestInput): VerifyApiKeyRequestResult {
  const presentedKey = extractPresentedKey(input);
  if (presentedKey === undefined) {
    return { ok: false, code: "missing-key", message: "API key header is required" };
  }
  if (presentedKey === malformedAuthorization) {
    return { ok: false, code: "malformed-authorization", message: "Authorization header must be a single bearer token" };
  }

  const presentedDigest = sha256ApiKey(presentedKey);
  let missingCredentialMaterial = false;

  for (const credential of input.credentials) {
    const expectedDigest = credentialDigest(credential);
    if (expectedDigest === undefined) {
      missingCredentialMaterial = true;
      continue;
    }
    if (!safeHexEqual(presentedDigest, expectedDigest)) continue;

    const receipt = ApiKeyVerificationReceiptSchema.parse({
      provider: "api-key",
      principal_id: credential.principalId,
      key_id: credential.keyId,
      verified_at: (input.now ?? new Date()).toISOString(),
      credential_sha256: presentedDigest,
      trace_id: input.traceId,
    });

    return { ok: true, credential, receipt };
  }

  if (input.credentials.length === 0 || missingCredentialMaterial) {
    return { ok: false, code: "missing-credential", message: "No usable API-key credentials were configured" };
  }
  return { ok: false, code: "invalid-key", message: "API key did not match any configured credential" };
}
