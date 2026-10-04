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
    paymentPolicy: {
      service: "coinbase-agentkit-x402",
      asset: "USDC",
      maxPayment: "0.03",
      requiredApprovalTool: "make_http_request",
      approvedByTool: "make_http_request",
    },
    inputSchema: schema,
    outputSchema: schema,
  },
], { targetNetwork: "base", requireSchemas: true, registeredServices: ["coinbase-agentkit-x402"], maxPayment: "0.05" });

console.log(formatCapabilityMatrix(matrix, "base dispatch"));
