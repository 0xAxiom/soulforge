import { describe, expect, it } from "vitest";
import { buildCapabilityMatrix } from "../../tools/capability-matrix/src/index.js";
import { scoreCapabilityMatrixCoverage } from "./capability-matrix-coverage.js";

describe("scoreCapabilityMatrixCoverage", () => {
  it("passes a complete network-aware matrix", () => {
    const report = buildCapabilityMatrix([
      {
        name: "wallet-read",
        networks: ["base"],
        sideEffects: ["read"],
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
      },
      {
        name: "x402-charge",
        networks: ["base"],
        sideEffects: ["economic"],
        requiresWallet: true,
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
        paymentPolicy: {
          service: "agentkit-x402",
          asset: "USDC",
          maxPayment: "0.02",
          requiredApprovalTool: "make_http_request",
          approvedByTool: "make_http_request",
        },
      },
    ], {
      targetNetwork: "base",
      requireSchemas: true,
      registeredServices: ["agentkit-x402"],
      maxPayment: "0.05",
    });

    const scored = scoreCapabilityMatrixCoverage(report, {
      expectedTools: ["wallet-read", "x402-charge"],
      targetNetwork: "base",
      requireReady: true,
    });

    expect(scored.passed).toBe(true);
    expect(scored.score).toBe(1);
    expect(scored.issues).toEqual([]);
    expect(scored.coveredTools).toEqual(["wallet-read", "x402-charge"]);
  });

  it("fails closed when an economic tool is not dispatch-ready", () => {
    const scored = scoreCapabilityMatrixCoverage({
      total_tools: 1,
      target_network: "base",
      rows: [],
      entries: [{
        tool: { name: "pay" },
        network_scope: ["base"],
        side_effects: ["economic"],
        supported_on_target: true,
        context_label: "base:economic:pay",
        issues: [{ tool: "pay", code: "economic_without_wallet_boundary", severity: "error", message: "missing wallet" }],
      }],
      issues: [{ tool: "pay", code: "economic_without_wallet_boundary", severity: "error", message: "missing wallet" }],
      ready_for_dispatch: false,
    }, { expectedTools: ["pay"], targetNetwork: "base", requireReady: true });

    expect(scored.passed).toBe(false);
    expect(scored.issues.map((issue) => issue.code)).toContain("blocking_issue");
    expect(scored.issues.map((issue) => issue.code)).toContain("not_ready");
  });

  it("reports malformed or incomplete matrices instead of trusting them", () => {
    const scored = scoreCapabilityMatrixCoverage({ total_tools: 2, entries: [] });

    expect(scored.passed).toBe(false);
    expect(scored.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "missing_field",
      "count_mismatch",
    ]));
  });
});
