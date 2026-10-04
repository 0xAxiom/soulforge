import { buildCapabilityMatrix, formatCapabilityMatrix } from "../src/index.js";

const schema = { type: "object", additionalProperties: false };

const matrix = buildCapabilityMatrix([
  {
    name: "registry-scan",
    description: "Read ERC-8257 registry manifests before tool selection",
    networks: ["base"],
    sideEffects: ["read"],
    inputSchema: schema,
    outputSchema: schema,
  },
  {
    name: "wallet-profiler",
    description: "Read wallet activity and summarize behavior",
    networks: ["base", "base-sepolia"],
    sideEffects: ["read"],
    inputSchema: schema,
    outputSchema: schema,
  },
  {
    name: "x402-paid-handler",
    description: "Verify payment and run a paid endpoint action",
    networks: ["base"],
    sideEffects: ["economic", "write"],
    requiresWallet: true,
    inputSchema: schema,
    outputSchema: schema,
  },
], { targetNetwork: "base", requireSchemas: true });

console.log(formatCapabilityMatrix(matrix, "base dispatch"));
