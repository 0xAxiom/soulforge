import { describe, expect, it } from "vitest";
import { handleA2AAgentCardDiscovery, resolveA2AAgentCardBaseUrl } from "./a2a-agent-card-discovery.js";
import type { EndpointManifestContract } from "./contracts.js";

const manifest: EndpointManifestContract = {
  name: "wallet-analyst",
  version: "0.1.0",
  description: "Profiles wallets for agent callers.",
  routes: [
    {
      path: "/api/profile",
      method: "POST",
      auth: "api-key",
      description: "Build an agent-digestible wallet profile.",
      input_schema: { type: "object" },
      output_schema: { type: "object" },
      side_effects: [],
      emits_observability: ["latency", "error"],
      replay: { deterministic: false, receipt_required: false, notes: "Depends on the supplied transaction snapshot." },
    },
  ],
  publisher: { name: "SoulForge" },
};

const now = new Date("2026-07-20T12:00:00.000Z");

describe("resolveA2AAgentCardBaseUrl", () => {
  it("normalizes explicit URLs", () => {
    expect(resolveA2AAgentCardBaseUrl({ baseUrl: "https://agent.example.com/path?q=1" })).toEqual({
      ok: true,
      baseUrl: "https://agent.example.com",
    });
  });

  it("derives a URL from forwarded headers", () => {
    expect(
      resolveA2AAgentCardBaseUrl({
        headers: { "x-forwarded-proto": "https", "x-forwarded-host": "agent.example.com" },
      })
    ).toEqual({ ok: true, baseUrl: "https://agent.example.com" });
  });

  it("fails closed without URL material", () => {
    const result = resolveA2AAgentCardBaseUrl({ headers: {} });
    expect(result).toMatchObject({ ok: false, code: "missing-base-url" });
  });
});

describe("handleA2AAgentCardDiscovery", () => {
  it("serves a valid Agent Card and discovery receipt from an explicit base URL", () => {
    const result = handleA2AAgentCardDiscovery({
      manifest,
      baseUrl: "https://wallet.example.com/ignored",
      agentId: "agent:wallet-analyst",
      streaming: true,
      extraTags: ["wallet"],
      traceId: "trace-1",
      now,
      cacheSeconds: 60,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
    expect(result.headers).toEqual({
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=60",
    });
    if (result.ok) {
      expect(result.body).toMatchObject({
        id: "agent:wallet-analyst",
        name: "wallet-analyst",
        url: "https://wallet.example.com",
        capabilities: { streaming: true },
      });
      expect(result.body.skills[0]?.tags).toContain("wallet");
      expect(result.receipt).toMatchObject({
        ok: true,
        endpoint: "/.well-known/agent.json",
        agent_id: "agent:wallet-analyst",
        base_url: "https://wallet.example.com",
        route_count: 1,
        skill_count: 1,
        discovered_at: "2026-07-20T12:00:00.000Z",
        trace_id: "trace-1",
      });
    }
  });

  it("derives base URL from forwarded headers", () => {
    const result = handleA2AAgentCardDiscovery({
      manifest,
      headers: new Headers({ "x-forwarded-proto": "https", "x-forwarded-host": "agent.forwarded.test" }),
      now,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.body.url).toBe("https://agent.forwarded.test");
      expect(result.receipt.base_url).toBe("https://agent.forwarded.test");
    }
  });

  it("rejects invalid manifests before card generation", () => {
    const result = handleA2AAgentCardDiscovery({
      manifest: { name: "missing-routes" },
      baseUrl: "https://agent.example.com",
      now,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(400);
    expect(result.body).toEqual({
      ok: false,
      code: "invalid-manifest",
      error: "Endpoint manifest does not satisfy the SoulForge endpoint contract",
    });
    expect(result.receipt).toMatchObject({ ok: false, code: "invalid-manifest" });
  });

  it("fails closed when no public base URL can be resolved", () => {
    const result = handleA2AAgentCardDiscovery({ manifest, headers: {}, now });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(400);
    if (result.ok) throw new Error("expected missing base URL to fail");
    expect(result.body.code).toBe("missing-base-url");
    expect(result.receipt).toMatchObject({ ok: false, code: "missing-base-url" });
  });
});
