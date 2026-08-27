import { checkEndpointInitialization } from "../src/index.js";

const manifest = {
  name: "ops-agent",
  version: "1.0.0",
  description: "Demo endpoint with startup readiness checks.",
  publisher: { name: "SoulForge" },
  routes: [
    {
      path: "/api/inspect",
      method: "POST",
      auth: "x402",
      description: "Paid URL inspection route.",
      input_schema: { type: "object", required: ["url"], properties: { url: { type: "string" } } },
      output_schema: { type: "object", required: ["summary"], properties: { summary: { type: "string" } } },
      side_effects: ["fetches requested URL"],
      emits_observability: ["latency", "error", "receipt"],
      replay: {
        deterministic: false,
        receipt_required: true,
        notes: "Replay uses a captured x402 receipt and response fixture.",
      },
      payment: { price_usd: "$0.005000", network: "base", pay_to_env: "PAY_TO_ADDRESS" },
    },
    {
      path: "/api/admin/replay",
      method: "POST",
      auth: "api-key",
      description: "Authenticated replay route.",
      input_schema: { type: "object", required: ["trace_id"], properties: { trace_id: { type: "string" } } },
      output_schema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } },
      side_effects: [],
      emits_observability: ["latency", "error"],
      replay: {
        deterministic: true,
        receipt_required: false,
        notes: "Replay is deterministic from trace ids.",
      },
    },
  ],
};

const result = checkEndpointInitialization({
  manifest,
  env: {
    PAY_TO_ADDRESS: "0x1111111111111111111111111111111111111111",
    API_KEY_SHA256: "sha256:digest-from-secret-store",
  },
  requiredTools: [
    { name: "url-inspector", available: true, purpose: "fetch and summarize inspected URLs" },
    { name: "observability-jsonl", available: true, purpose: "persist receipts before response" },
  ],
  now: new Date("2026-08-26T14:00:00.000Z"),
});

console.log(JSON.stringify(result, null, 2));
