import { handleA2AAgentCardDiscovery } from "../src/a2a-agent-card-discovery.js";
import type { EndpointManifestContract } from "../src/contracts.js";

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
      replay: { deterministic: false, receipt_required: false, notes: "Demo uses a static wallet snapshot." },
    },
  ],
  publisher: { name: "SoulForge" },
};

const result = handleA2AAgentCardDiscovery({
  manifest,
  headers: {
    "x-forwarded-proto": "https",
    "x-forwarded-host": "wallet-analyst.example.com",
  },
  traceId: "demo-trace-a2a-card",
  extraTags: ["wallet", "demo"],
});

console.log(JSON.stringify({ status: result.status, body: result.body, receipt: result.receipt }, null, 2));
