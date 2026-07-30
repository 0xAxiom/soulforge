import { EndpointManifestContractSchema, createEndpointToolInvocation, endpointToolsFromManifest } from "../src/index.js";

const manifest = EndpointManifestContractSchema.parse({
  name: "Market Brief Endpoint",
  version: "0.1.0",
  description: "A paid endpoint that can also be advertised as one callable tool.",
  publisher: { name: "SoulForge" },
  routes: [
    {
      path: "/api/market-brief",
      method: "POST",
      auth: "x402",
      description: "Create an agent-ready market brief after payment.",
      input_schema: {
        type: "object",
        required: ["topic"],
        properties: {
          topic: { type: "string" },
          horizon_days: { type: "integer" },
        },
      },
      output_schema: { type: "object", properties: { brief: { type: "string" } } },
      side_effects: ["queries curated market notes"],
      emits_observability: ["latency", "error", "receipt"],
      replay: { deterministic: false, receipt_required: true, notes: "Replay uses captured endpoint output and x402 receipt id." },
      payment: { price_usd: "$0.010000", network: "base", pay_to_env: "PAY_TO_ADDRESS" },
    },
  ],
});

const [tool] = endpointToolsFromManifest(manifest);
if (tool === undefined) throw new Error("expected endpoint tool");

const invocation = createEndpointToolInvocation({
  tool,
  input: { topic: "Base agent tooling", horizon_days: 7 },
  trace: { trace_id: "trace-endpoint-tool-demo", session_id: "session-demo", turn_id: "turn-1" },
  paymentReceipt: {
    provider: "x402",
    network: "base",
    amount_usd: "0.01",
    pay_to: "0x1111111111111111111111111111111111111111",
    receipt_id: "receipt-demo-1",
  },
});

if (!invocation.ok) {
  throw new Error(`${invocation.code}: ${invocation.message}`);
}

console.log(
  JSON.stringify(
    {
      tool_name: tool.name,
      auth: tool.auth,
      route: tool.route.path,
      side_effects: tool.side_effects,
      invocation: invocation.invocation,
      note: "The adapter produced a typed invocation artifact; route business logic still owns execution.",
    },
    null,
    2
  )
);
