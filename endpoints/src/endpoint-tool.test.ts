import { describe, expect, it } from "vitest";
import { EndpointManifestContractSchema } from "./contracts.js";
import {
  createEndpointToolInvocation,
  endpointToolFromRoute,
  endpointToolName,
  endpointToolsFromManifest,
  validateEndpointToolInput,
} from "./endpoint-tool.js";

const manifest = EndpointManifestContractSchema.parse({
  name: "Research Brief",
  version: "1.2.0",
  description: "Endpoint surface that can be exposed as callable tools.",
  publisher: { name: "SoulForge" },
  routes: [
    {
      path: "/api/brief",
      method: "POST",
      auth: "x402",
      description: "Create a paid research brief.",
      input_schema: {
        type: "object",
        required: ["topic"],
        properties: {
          topic: { type: "string" },
          depth: { type: "integer" },
        },
      },
      output_schema: { type: "object", properties: { brief: { type: "string" } } },
      side_effects: ["calls summarizer"],
      emits_observability: ["latency", "error", "receipt"],
      replay: { deterministic: false, receipt_required: true, notes: "Replay joins response to receipt id." },
      payment: { price_usd: "$0.005", network: "base-sepolia", pay_to_env: "PAY_TO_ADDRESS" },
    },
    {
      path: "/health",
      method: "GET",
      auth: "free",
      description: "Health check.",
      input_schema: { type: "object" },
      output_schema: { type: "object" },
      side_effects: [],
      emits_observability: ["latency", "error"],
      replay: { deterministic: true, receipt_required: false, notes: "Pure status response." },
    },
  ],
});

const paidRoute = manifest.routes[0];
if (paidRoute === undefined) throw new Error("fixture route missing");

describe("endpoint tool adapter", () => {
  it("derives stable safe tool names from manifest routes", () => {
    expect(endpointToolName(manifest.name, paidRoute)).toBe("research_brief_post_api_brief");
    expect(endpointToolsFromManifest(manifest).map((tool) => tool.name)).toEqual([
      "research_brief_post_api_brief",
      "research_brief_get_health",
    ]);
  });

  it("preserves route contracts so an endpoint can be called as one tool", () => {
    const tool = endpointToolFromRoute(manifest, paidRoute);

    expect(tool).toMatchObject({
      name: "research_brief_post_api_brief",
      auth: "x402",
      manifest_name: "Research Brief",
      manifest_version: "1.2.0",
      side_effects: ["calls summarizer"],
    });
    expect(tool.route.payment?.price_usd).toBe("$0.005");
  });

  it("preflights required keys and simple JSON-schema property types", () => {
    const tool = endpointToolFromRoute(manifest, paidRoute);

    expect(validateEndpointToolInput(tool, { topic: "Base agents", depth: 2 })).toEqual({ ok: true, issues: [] });
    expect(validateEndpointToolInput(tool, { depth: "deep" })).toMatchObject({
      ok: false,
      issues: [
        { code: "missing-required-key", path: "$.topic" },
        { code: "type-mismatch", path: "$.depth" },
      ],
    });
  });

  it("creates a typed EndpointInvocation without executing the endpoint", () => {
    const tool = endpointToolFromRoute(manifest, paidRoute);
    const result = createEndpointToolInvocation({
      tool,
      input: { topic: "Base agents", depth: 1 },
      trace: { trace_id: "trace-endpoint-tool", session_id: "session-a", turn_id: "turn-1" },
      paymentReceipt: {
        provider: "x402",
        network: "base-sepolia",
        amount_usd: "0.005",
        pay_to: "0x1111111111111111111111111111111111111111",
        receipt_id: "paid-1",
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.invocation).toMatchObject({
      route: "/api/brief",
      input: { topic: "Base agents", depth: 1 },
      trace: { trace_id: "trace-endpoint-tool", session_id: "session-a", turn_id: "turn-1" },
    });
  });
});
