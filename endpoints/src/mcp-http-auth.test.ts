import { describe, expect, it } from "vitest";
import { sha256ApiKey } from "./api-key.js";
import {
  buildMcpProtectedResourceMetadata,
  mcpBearerChallenge,
  verifyMcpHttpAuth,
} from "./mcp-http-auth.js";

const now = new Date("2026-07-14T09:10:00.000Z");
const apiKey = "sf_mcp_remote_key_123";
const credentials = [
  {
    keyId: "mcp-remote-key",
    principalId: "agent:mcp-client",
    sha256: sha256ApiKey(apiKey),
  },
];

describe("mcp http auth boundary", () => {
  it("builds OAuth protected resource metadata for MCP clients", () => {
    expect(
      buildMcpProtectedResourceMetadata({
        resource: "https://example.com/mcp",
        authorizationServers: ["https://auth.example.com"],
        scopesSupported: ["mcp:read", "mcp:write"],
        resourceDocumentation: "https://example.com/docs/mcp",
      })
    ).toEqual({
      resource: "https://example.com/mcp",
      authorization_servers: ["https://auth.example.com"],
      scopes_supported: ["mcp:read", "mcp:write"],
      bearer_methods_supported: ["header"],
      resource_documentation: "https://example.com/docs/mcp",
    });
  });

  it("allows loopback-only mode for local HTTP adapters", () => {
    const result = verifyMcpHttpAuth({
      mode: "loopback-only",
      headers: {},
      remoteAddr: "127.0.0.1",
      now,
      traceId: "trace-local-mcp",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.receipt).toEqual({
      provider: "mcp-http-auth",
      mode: "loopback-only",
      verified_at: "2026-07-14T09:10:00.000Z",
      remote_addr: "127.0.0.1",
      trace_id: "trace-local-mcp",
    });
  });

  it("rejects non-loopback requests before MCP handlers run", () => {
    expect(
      verifyMcpHttpAuth({
        mode: "loopback-only",
        headers: {},
        remoteAddr: "203.0.113.10",
        now,
      })
    ).toMatchObject({
      ok: false,
      code: "loopback-only",
      status: 403,
      wwwAuthenticate: mcpBearerChallenge("/.well-known/oauth-protected-resource"),
    });
  });

  it("accepts bearer auth and nests the safe API-key receipt", () => {
    const result = verifyMcpHttpAuth({
      mode: "bearer",
      headers: { authorization: `Bearer ${apiKey}` },
      credentials,
      remoteAddr: "198.51.100.22",
      now,
      traceId: "trace-remote-mcp",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.receipt).toMatchObject({
      provider: "mcp-http-auth",
      mode: "bearer",
      verified_at: "2026-07-14T09:10:00.000Z",
      remote_addr: "198.51.100.22",
      trace_id: "trace-remote-mcp",
      api_key_receipt: {
        provider: "api-key",
        principal_id: "agent:mcp-client",
        key_id: "mcp-remote-key",
        credential_sha256: sha256ApiKey(apiKey),
      },
    });
    expect(JSON.stringify(result.receipt)).not.toContain(apiKey);
  });

  it("fails closed for remote bearer requests without a valid credential", () => {
    expect(
      verifyMcpHttpAuth({
        mode: "bearer",
        headers: { authorization: "Bearer wrong" },
        credentials,
        now,
      })
    ).toMatchObject({ ok: false, code: "invalid-key", status: 401 });
  });
});
