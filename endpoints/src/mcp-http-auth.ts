import { createHash } from "node:crypto";
import { z } from "zod";
import type { ApiKeyCredential, ApiKeyVerificationReceipt } from "./api-key.js";
import { ApiKeyVerificationReceiptSchema, verifyApiKeyRequest } from "./api-key.js";

export const McpHttpAuthErrorCodeSchema = z.enum([
  "loopback-only",
  "missing-key",
  "missing-credential",
  "malformed-authorization",
  "invalid-key",
]);
export type McpHttpAuthErrorCode = z.infer<typeof McpHttpAuthErrorCodeSchema>;

export const McpOAuthProxyErrorCodeSchema = z.enum([
  "redirect-mismatch",
  "missing-state",
  "invalid-state",
  "missing-code",
  "token-passthrough",
  "invalid-callback-url",
  "invalid-registered-redirect-uri",
]);
export type McpOAuthProxyErrorCode = z.infer<typeof McpOAuthProxyErrorCodeSchema>;

export const McpProtectedResourceMetadataSchema = z.object({
  resource: z.url(),
  authorization_servers: z.array(z.url()).default([]),
  scopes_supported: z.array(z.string().min(1)).default(["mcp:read"]),
  bearer_methods_supported: z.array(z.literal("header")).default(["header"]),
  resource_documentation: z.url().optional(),
});
export type McpProtectedResourceMetadata = z.infer<typeof McpProtectedResourceMetadataSchema>;

export const McpHttpAuthReceiptSchema = z.object({
  provider: z.literal("mcp-http-auth"),
  mode: z.enum(["loopback-only", "bearer"]),
  verified_at: z.iso.datetime(),
  remote_addr: z.string().min(1).optional(),
  trace_id: z.string().min(1).optional(),
  api_key_receipt: ApiKeyVerificationReceiptSchema.optional(),
});
export type McpHttpAuthReceipt = z.infer<typeof McpHttpAuthReceiptSchema>;

export const McpOAuthProxyCallbackReceiptSchema = z.object({
  provider: z.literal("mcp-oauth-proxy"),
  verified_at: z.iso.datetime(),
  redirect_uri: z.url(),
  state_sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  code_present: z.literal(true),
  trace_id: z.string().min(1).optional(),
});
export type McpOAuthProxyCallbackReceipt = z.infer<typeof McpOAuthProxyCallbackReceiptSchema>;

export interface BuildMcpProtectedResourceMetadataInput {
  resource: string;
  authorizationServers?: string[];
  scopesSupported?: string[];
  resourceDocumentation?: string;
}

export interface VerifyMcpHttpAuthInput {
  headers: Headers | Record<string, string | string[] | undefined>;
  credentials?: ApiKeyCredential[];
  mode: "loopback-only" | "bearer";
  remoteAddr?: string;
  now?: Date;
  traceId?: string;
}

export interface VerifyMcpOAuthProxyCallbackInput {
  callbackUrl: string;
  registeredRedirectUri: string;
  expectedState: string;
  now?: Date;
  traceId?: string;
}

export type VerifyMcpHttpAuthResult =
  | {
      ok: true;
      receipt: McpHttpAuthReceipt;
      wwwAuthenticate?: string;
      status: 200;
    }
  | {
      ok: false;
      code: McpHttpAuthErrorCode;
      message: string;
      status: 401 | 403;
      wwwAuthenticate: string;
    };

export type VerifyMcpOAuthProxyCallbackResult =
  | {
      ok: true;
      receipt: McpOAuthProxyCallbackReceipt;
    }
  | {
      ok: false;
      code: McpOAuthProxyErrorCode;
      message: string;
      status: 400;
    };

function isLoopbackAddress(remoteAddr: string | undefined): boolean {
  if (remoteAddr === undefined || remoteAddr.trim() === "") return false;
  const normalized = remoteAddr.trim().toLowerCase();
  return normalized === "127.0.0.1" || normalized === "::1" || normalized === "localhost" || normalized === "[::1]";
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function parseHttpsUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return undefined;
    url.hash = "";
    return url;
  } catch {
    return undefined;
  }
}

const OAUTH_RESPONSE_PARAMS = new Set(["code", "state", "error", "error_description", "error_uri"]);
const TOKEN_PASSTHROUGH_PARAMS = new Set(["access_token", "id_token", "refresh_token", "token"]);

function stripOAuthResponseParams(url: URL): string {
  const sanitized = new URL(url.toString());
  for (const key of [...sanitized.searchParams.keys()]) {
    if (OAUTH_RESPONSE_PARAMS.has(key)) sanitized.searchParams.delete(key);
  }
  return sanitized.toString();
}

function containsTokenPassthrough(url: URL): boolean {
  for (const key of url.searchParams.keys()) {
    if (TOKEN_PASSTHROUGH_PARAMS.has(key)) return true;
  }
  return url.hash !== "";
}

export function buildMcpProtectedResourceMetadata(
  input: BuildMcpProtectedResourceMetadataInput
): McpProtectedResourceMetadata {
  return McpProtectedResourceMetadataSchema.parse({
    resource: input.resource,
    authorization_servers: input.authorizationServers ?? [],
    scopes_supported: input.scopesSupported ?? ["mcp:read"],
    bearer_methods_supported: ["header"],
    resource_documentation: input.resourceDocumentation,
  });
}

export function mcpBearerChallenge(metadataUrl?: string): string {
  const parts = ['Bearer realm="soulforge-mcp"'];
  if (metadataUrl !== undefined && metadataUrl.trim() !== "") {
    parts.push(`resource_metadata="${metadataUrl}"`);
  }
  return parts.join(", ");
}

/**
 * Verify an OAuth proxy callback before it can mint a bearer/API-key credential
 * for a remote MCP client.
 *
 * SoulForge's reference MCP server does not implement OAuth. This helper is for
 * deployments that deliberately put an OAuth proxy in front of an HTTP MCP
 * adapter. It keeps the proxy boundary narrow: exact HTTPS redirect URI, exact
 * state match, authorization-code only, and no access/refresh/id-token material
 * in the callback URL or receipt.
 */
export function verifyMcpOAuthProxyCallback(
  input: VerifyMcpOAuthProxyCallbackInput
): VerifyMcpOAuthProxyCallbackResult {
  const rawCallback = (() => {
    try {
      return new URL(input.callbackUrl);
    } catch {
      return undefined;
    }
  })();
  if (rawCallback !== undefined && (rawCallback.hash !== "" || [...rawCallback.searchParams.keys()].some((key) => TOKEN_PASSTHROUGH_PARAMS.has(key)))) {
    return {
      ok: false,
      code: "token-passthrough",
      message: "OAuth proxy callbacks must not pass access, refresh, ID, or fragment tokens to MCP handlers",
      status: 400,
    };
  }

  const callback = parseHttpsUrl(input.callbackUrl);
  if (callback === undefined) {
    return {
      ok: false,
      code: "invalid-callback-url",
      message: "OAuth proxy callback URL must be a valid HTTPS URL",
      status: 400,
    };
  }

  const registered = parseHttpsUrl(input.registeredRedirectUri);
  if (registered === undefined) {
    return {
      ok: false,
      code: "invalid-registered-redirect-uri",
      message: "Registered MCP OAuth redirect URI must be a valid HTTPS URL",
      status: 400,
    };
  }

  if (containsTokenPassthrough(callback)) {
    return {
      ok: false,
      code: "token-passthrough",
      message: "OAuth proxy callbacks must not pass access, refresh, ID, or fragment tokens to MCP handlers",
      status: 400,
    };
  }

  if (stripOAuthResponseParams(callback) !== registered.toString()) {
    return {
      ok: false,
      code: "redirect-mismatch",
      message: "OAuth proxy callback did not match the registered MCP redirect URI exactly",
      status: 400,
    };
  }

  const state = callback.searchParams.get("state");
  if (state === null || state === "") {
    return { ok: false, code: "missing-state", message: "OAuth proxy callback is missing state", status: 400 };
  }

  if (state !== input.expectedState) {
    return { ok: false, code: "invalid-state", message: "OAuth proxy callback state did not match", status: 400 };
  }

  const code = callback.searchParams.get("code");
  if (code === null || code === "") {
    return { ok: false, code: "missing-code", message: "OAuth proxy callback is missing an authorization code", status: 400 };
  }

  const receipt = McpOAuthProxyCallbackReceiptSchema.parse({
    provider: "mcp-oauth-proxy",
    verified_at: (input.now ?? new Date()).toISOString(),
    redirect_uri: registered.toString(),
    state_sha256: sha256(state),
    code_present: true,
    trace_id: input.traceId,
  });
  return { ok: true, receipt };
}

/**
 * Verify a remotely exposed MCP HTTP request before dispatching to MCP handlers.
 *
 * Stdio MCP remains the default local transport. If a caller adapts the server
 * to HTTP, this boundary forces either loopback-only access or bearer key
 * verification before any resource or tool handler runs.
 */
export function verifyMcpHttpAuth(input: VerifyMcpHttpAuthInput): VerifyMcpHttpAuthResult {
  const verifiedAt = (input.now ?? new Date()).toISOString();
  const challenge = mcpBearerChallenge("/.well-known/oauth-protected-resource");

  if (input.mode === "loopback-only") {
    if (!isLoopbackAddress(input.remoteAddr)) {
      return {
        ok: false,
        code: "loopback-only",
        message: "Remote MCP HTTP access is disabled unless the request is loopback local",
        status: 403,
        wwwAuthenticate: challenge,
      };
    }

    const receipt = McpHttpAuthReceiptSchema.parse({
      provider: "mcp-http-auth",
      mode: "loopback-only",
      verified_at: verifiedAt,
      remote_addr: input.remoteAddr,
      trace_id: input.traceId,
    });
    return { ok: true, receipt, status: 200 };
  }

  const apiKeyInput: Parameters<typeof verifyApiKeyRequest>[0] = {
    headers: input.headers,
    credentials: input.credentials ?? [],
  };
  if (input.now !== undefined) apiKeyInput.now = input.now;
  if (input.traceId !== undefined) apiKeyInput.traceId = input.traceId;

  const apiKeyResult = verifyApiKeyRequest(apiKeyInput);

  if (!apiKeyResult.ok) {
    return {
      ok: false,
      code: apiKeyResult.code,
      message: apiKeyResult.message,
      status: 401,
      wwwAuthenticate: challenge,
    };
  }

  const receipt = McpHttpAuthReceiptSchema.parse({
    provider: "mcp-http-auth",
    mode: "bearer",
    verified_at: verifiedAt,
    remote_addr: input.remoteAddr,
    trace_id: input.traceId,
    api_key_receipt: apiKeyResult.receipt,
  });
  return { ok: true, receipt, status: 200 };
}
