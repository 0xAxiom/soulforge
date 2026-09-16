import { buildToolTaxonomy, formatToolTaxonomy } from "../src/index.js";

const inputSchema = { type: "object", properties: {}, additionalProperties: false };
const outputSchema = { type: "object", properties: {}, additionalProperties: false };

const tools = [
  {
    name: "bankr-swap",
    description: "Swap tokens on Base and return x402/transaction receipts",
    tags: ["defi", "payment"],
    networks: ["base", "base-sepolia"],
    inputSchema,
    outputSchema,
  },
  {
    name: "registry-scanner",
    description: "Scan ERC-8257 registry manifests for callable endpoints",
    tags: ["mcp", "registry", "read"],
    sideEffects: ["read" as const],
    inputSchema,
    outputSchema,
  },
  {
    name: "memory-recall",
    description: "Read local memory records and session snapshots",
    tags: ["memory", "recall"],
    inputSchema,
    outputSchema,
  },
  {
    name: "tweet-reply",
    description: "Publish a social reply when the public-output gate passes",
    tags: ["twitter", "social"],
    inputSchema,
    outputSchema,
  },
];

const report = buildToolTaxonomy(tools, {
  requireNetworkForEconomic: true,
  requireSchemas: true,
  preferredDomains: ["finance", "infrastructure", "memory", "social"],
});

console.log(formatToolTaxonomy(report, "SoulForge demo taxonomy"));
