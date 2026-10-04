import { describe, expect, it } from "vitest";
import { buildCapabilityMatrix, formatCapabilityMatrix } from "./index.js";

const schema = { type: "object", additionalProperties: false };

describe("capability-matrix", () => {
  it("builds a network-aware dispatch matrix", () => {
    const report = buildCapabilityMatrix([
      {
        name: "wallet-profile",
        description: "Read wallet history",
        networks: ["base", "base-sepolia"],
        sideEffects: ["read"],
        inputSchema: schema,
        outputSchema: schema,
      },
      {
        name: "x402-charge",
        description: "Verify payment and execute paid action",
        networks: ["base"],
        sideEffects: ["economic", "write"],
        requiresWallet: true,
        inputSchema: schema,
        outputSchema: schema,
      },
    ], { targetNetwork: "base", requireSchemas: true });

    expect(report.ready_for_dispatch).toBe(true);
    expect(report.rows.map((row) => row.network)).toEqual(["base", "base-sepolia"]);
    expect(report.rows[0]?.economic_count).toBe(1);
    expect(report.entries.map((entry) => entry.context_label)).toEqual([
      "base+base-sepolia:read:wallet-profile",
      "base:economic+write:x402-charge",
    ]);
  });

  it("blocks tools unsupported on the requested target network", () => {
    const report = buildCapabilityMatrix([
      { name: "sepolia-only", networks: ["base-sepolia"], sideEffects: ["read"] },
    ], { targetNetwork: "base" });

    expect(report.ready_for_dispatch).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("unsupported_target_network");
  });

  it("requires explicit wallet boundary for economic tools", () => {
    const report = buildCapabilityMatrix([
      { name: "token-send", networks: ["base"], sideEffects: ["economic"] },
    ]);

    expect(report.ready_for_dispatch).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("economic_without_wallet_boundary");
  });

  it("blocks AgentKit x402 paid requests without registered service, USDC, cap, and approval evidence", () => {
    const report = buildCapabilityMatrix([
      {
        name: "retry_http_request_with_x402",
        networks: ["base"],
        sideEffects: ["economic", "write"],
        requiresWallet: true,
        inputSchema: schema,
        outputSchema: schema,
        paymentPolicy: {
          service: "unknown-service",
          asset: "eth",
          maxPayment: "0.25",
          requiredApprovalTool: "make_http_request",
          approvedByTool: "direct_model_call",
        },
      },
    ], { targetNetwork: "base", registeredServices: ["coinbase-agentkit-x402"], maxPayment: "0.05" });

    expect(report.ready_for_dispatch).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual([
      "payment_unregistered_service",
      "payment_non_usdc_asset",
      "payment_exceeds_cap",
      "payment_missing_approval_evidence",
    ]);
  });

  it("allows AgentKit x402 paid requests with preflight approval evidence", () => {
    const report = buildCapabilityMatrix([
      {
        name: "retry_http_request_with_x402",
        networks: ["base"],
        sideEffects: ["economic", "write"],
        requiresWallet: true,
        inputSchema: schema,
        outputSchema: schema,
        paymentPolicy: {
          service: "coinbase-agentkit-x402",
          asset: "USDC",
          maxPayment: "0.03",
          requiredApprovalTool: "make_http_request",
          approvedByTool: "make_http_request",
        },
      },
    ], { targetNetwork: "base", registeredServices: ["coinbase-agentkit-x402"], maxPayment: "0.05" });

    expect(report.ready_for_dispatch).toBe(true);
    expect(report.issues).toEqual([]);
  });

  it("formats a compact planner briefing", () => {
    const report = buildCapabilityMatrix([
      { name: "memory-recall", networks: ["local"], sideEffects: ["read"] },
    ], { targetNetwork: "local" });

    expect(formatCapabilityMatrix(report, "demo")).toContain("demo: 1 tools, target=local, ready=true");
    expect(formatCapabilityMatrix(report)).toContain("memory-recall");
  });
});
