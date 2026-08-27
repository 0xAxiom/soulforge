import { describe, expect, it } from "vitest";
import { checkEndpointInitialization } from "./initialize.js";

const now = new Date("2026-08-26T14:00:00.000Z");

const baseRoute = {
  path: "/api/run",
  method: "POST",
  description: "Run the endpoint.",
  input_schema: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] },
  output_schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
  side_effects: ["calls local tool"],
  emits_observability: ["latency", "error"],
  replay: {
    deterministic: false,
    receipt_required: false,
    notes: "Replay uses captured tool summaries.",
  },
} as const;

const manifest = {
  name: "startup-demo",
  version: "1.0.0",
  description: "Endpoint startup readiness demo.",
  publisher: { name: "SoulForge" },
  routes: [
    {
      ...baseRoute,
      auth: "x402",
      emits_observability: ["latency", "error", "receipt"],
      replay: { ...baseRoute.replay, receipt_required: true },
      payment: { price_usd: "$0.010000", network: "base", pay_to_env: "PAY_TO_ADDRESS" },
    },
    {
      ...baseRoute,
      path: "/api/admin",
      auth: "api-key",
      side_effects: ["writes durable job state"],
    },
    {
      ...baseRoute,
      path: "/api/callback",
      auth: "webhook",
      side_effects: ["dispatches signed callback"],
    },
  ],
};

describe("checkEndpointInitialization", () => {
  it("returns a startup receipt when endpoint contracts, credentials, and tools are ready", () => {
    const result = checkEndpointInitialization({
      manifest,
      env: {
        PAY_TO_ADDRESS: "0x1111111111111111111111111111111111111111",
        API_KEY_SHA256: "credential-digest",
        WEBHOOK_SECRET: "local-demo-secret",
      },
      requiredTools: [
        { name: "wallet-profiler", available: true },
        { name: "url-inspector", available: true },
      ],
      now,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.issues.map((issue) => issue.code).join(","));

    expect(result.receipt).toEqual({
      endpoint_name: "startup-demo",
      version: "1.0.0",
      checked_at: "2026-08-26T14:00:00.000Z",
      route_count: 3,
      ready_route_count: 3,
      required_tool_count: 2,
      required_tools: ["url-inspector", "wallet-profiler"],
      payment_envs_checked: ["PAY_TO_ADDRESS"],
      api_key_envs_checked: ["API_KEY_SHA256"],
      webhook_secret_envs_checked: ["WEBHOOK_SECRET"],
    });
  });

  it("fails closed for missing payment/API/webhook credentials before route handlers can run", () => {
    const result = checkEndpointInitialization({ manifest, env: {}, requiredTools: [], now });

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toEqual([
      "missing_payment_env",
      "missing_api_key_credentials_env",
      "missing_webhook_secret_env",
    ]);
    expect(result.receipt?.ready_route_count).toBe(0);
  });

  it("catches duplicate routes and unavailable required tools", () => {
    const result = checkEndpointInitialization({
      manifest: { ...manifest, routes: [manifest.routes[0], manifest.routes[0]] },
      env: { PAY_TO_ADDRESS: "0x1111111111111111111111111111111111111111" },
      requiredTools: [
        { name: "wallet-profiler", available: true },
        { name: "wallet-profiler", available: true },
        { name: "bankr", available: false },
      ],
      now,
    });

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain("duplicate_route");
    expect(result.issues.map((issue) => issue.code)).toContain("duplicate_required_tool");
    expect(result.issues.map((issue) => issue.code)).toContain("missing_required_tool");
  });

  it("reports malformed manifests as initialization issues instead of throwing", () => {
    const result = checkEndpointInitialization({ manifest: { ...manifest, routes: [] }, env: {}, now });

    expect(result.ok).toBe(false);
    expect(result.issues[0]?.code).toBe("manifest_invalid");
  });
});
