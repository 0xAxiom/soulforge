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

function isLoopbackAddress(remoteAddr: string | undefined): boolean {
  if (remoteAddr === undefined || remoteAddr.trim() === "") return false;
  const normalized = remoteAddr.trim().toLowerCase();
  return normalized === "127.0.0.1" || normalized === "::1" || normalized === "localhost" || normalized === "[::1]";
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
