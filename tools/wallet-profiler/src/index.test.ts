import { describe, it, expect } from "vitest";
import { WalletProfilerInputSchema, SUPPORTED_NETWORKS, assessWalletAuthority, buildWalletAgentDigest, classifyWalletBehavior, inferWalletRiskFlags, summarizeWalletFlow, summarizeWalletRecency } from "./index.js";

describe("WalletProfilerInputSchema", () => {
  it("accepts a valid base address", () => {
    const result = WalletProfilerInputSchema.safeParse({
      address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
      network: "base"
    });
    expect(result.success).toBe(true);
  });

  it("rejects non-hex address", () => {
    const result = WalletProfilerInputSchema.safeParse({ address: "not-an-address" });
    expect(result.success).toBe(false);
  });

  it("rejects address with wrong length", () => {
    const result = WalletProfilerInputSchema.safeParse({ address: "0x1234" });
    expect(result.success).toBe(false);
  });

  it("defaults network to base", () => {
    const result = WalletProfilerInputSchema.safeParse({
      address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.network).toBe("base");
  });

  it("accepts all supported networks", () => {
    for (const network of SUPPORTED_NETWORKS) {
      const result = WalletProfilerInputSchema.safeParse({
        address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
        network
      });
      expect(result.success, `Expected ${network} to be valid`).toBe(true);
    }
  });

  it("rejects unsupported network", () => {
    const result = WalletProfilerInputSchema.safeParse({
      address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
      network: "polygon"
    });
    expect(result.success).toBe(false);
  });

  it("defaults includeTokenBalances to false", () => {
    const result = WalletProfilerInputSchema.safeParse({
      address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.includeTokenBalances).toBe(false);
  });

  it("rejects recentTxLimit above max", () => {
    const result = WalletProfilerInputSchema.safeParse({
      address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
      recentTxLimit: 100
    });
    expect(result.success).toBe(false);
  });

  it("builds risk flags from recent transaction shape", () => {
    const flags = inferWalletRiskFlags({
      transactionCount: 2,
      activityTier: "light",
      isContract: false,
      tokenBalances: [],
      recentTransactions: [
        {
          hash: "0x1",
          blockNumber: 1,
          timestamp: "2026-07-02T00:00:00.000Z",
          from: "0x1111111111111111111111111111111111111111",
          to: "0x2222222222222222222222222222222222222222",
          valueEth: "0.1",
          isInbound: false
        }
      ],
      errors: ["recent_tx: rate limited"]
    });

    expect(flags).toEqual(["thin_history", "partial_profile", "recent_outbound_only"]);
  });

  it("summarizes sampled flow by direction and top counterparty", () => {
    const wallet = "0x2222222222222222222222222222222222222222";
    const counterparty = "0x1111111111111111111111111111111111111111";
    const flow = summarizeWalletFlow(wallet, [
      {
        hash: "0x1",
        blockNumber: 1,
        timestamp: "2026-07-02T00:00:00.000Z",
        from: counterparty,
        to: wallet,
        valueEth: "0.1",
        isInbound: true
      },
      {
        hash: "0x2",
        blockNumber: 2,
        timestamp: "2026-07-03T00:00:00.000Z",
        from: wallet,
        to: counterparty,
        valueEth: "0.25",
        isInbound: false
      },
      {
        hash: "0x3",
        blockNumber: 3,
        timestamp: "2026-07-04T00:00:00.000Z",
        from: "0x3333333333333333333333333333333333333333",
        to: wallet,
        valueEth: "1",
        isInbound: true
      }
    ]);

    expect(flow.direction).toBe("mixed");
    expect(flow.inboundCount).toBe(2);
    expect(flow.outboundCount).toBe(1);
    expect(flow.uniqueCounterparties).toBe(2);
    expect(flow.topCounterparties[0]).toEqual({
      address: counterparty,
      interactions: 2,
      inbound: 1,
      outbound: 1,
      totalValueEth: "0.35"
    });
    expect(flow.digest).toContain("mixed; 2 inbound / 1 outbound");
  });

  it("classifies behavior tags and planner notes from sampled flow", () => {
    const flow = summarizeWalletFlow("0x2222222222222222222222222222222222222222", [
      {
        hash: "0x1",
        blockNumber: 1,
        timestamp: "2026-07-02T00:00:00.000Z",
        from: "0x1111111111111111111111111111111111111111",
        to: "0x2222222222222222222222222222222222222222",
        valueEth: "0.1",
        isInbound: true
      },
      {
        hash: "0x2",
        blockNumber: 2,
        timestamp: "2026-07-03T00:00:00.000Z",
        from: "0x3333333333333333333333333333333333333333",
        to: "0x2222222222222222222222222222222222222222",
        valueEth: "0.2",
        isInbound: true
      },
      {
        hash: "0x3",
        blockNumber: 3,
        timestamp: "2026-07-04T00:00:00.000Z",
        from: "0x4444444444444444444444444444444444444444",
        to: "0x2222222222222222222222222222222222222222",
        valueEth: "0.3",
        isInbound: true
      }
    ]);

    const behavior = classifyWalletBehavior({
      transactionCount: 14,
      activityTier: "active",
      isContract: false,
      tokenBalances: [],
      riskFlags: [],
      flowSummary: flow
    });

    expect(behavior.primaryUseCase).toBe("flow_sink");
    expect(behavior.confidence).toBe("high");
    expect(behavior.tags).toEqual(["active_eoa", "inbound_sink"]);
    expect(behavior.plannerNotes).toContain("Recent sample only receives funds; verify spend authority separately before planning outbound actions.");
    expect(behavior.digest).toContain("flow_sink");
  });

  it("keeps behavior confidence low for partial profiles", () => {
    const behavior = classifyWalletBehavior({
      transactionCount: 0,
      activityTier: "inactive",
      isContract: false,
      tokenBalances: [],
      riskFlags: ["no_transaction_history", "partial_profile"],
      flowSummary: summarizeWalletFlow("0x2222222222222222222222222222222222222222", [])
    });

    expect(behavior.primaryUseCase).toBe("cold_wallet");
    expect(behavior.confidence).toBe("low");
    expect(behavior.tags).toEqual(["new_wallet", "partial_profile"]);
    expect(behavior.plannerNotes.length).toBe(2);
  });

  it("assesses EOA outbound authority separately from behavior", () => {
    const authority = assessWalletAuthority({
      nativeBalanceWei: "100000000000000000",
      transactionCount: 12,
      isContract: false,
      riskFlags: [],
      flowSummary: summarizeWalletFlow("0x2222222222222222222222222222222222222222", [
        {
          hash: "0x1",
          blockNumber: 1,
          timestamp: "2026-07-02T00:00:00.000Z",
          from: "0x2222222222222222222222222222222222222222",
          to: "0x1111111111111111111111111111111111111111",
          valueEth: "0.01",
          isInbound: false
        }
      ])
    });

    expect(authority.status).toBe("eoa_possible");
    expect(authority.canLikelySign).toBe(true);
    expect(authority.outboundReady).toBe(true);
    expect(authority.digest).toContain("outbound=true");
  });

  it("fails closed for contract and inbound-only authority signals", () => {
    const inboundFlow = summarizeWalletFlow("0x2222222222222222222222222222222222222222", [
      {
        hash: "0x1",
        blockNumber: 1,
        timestamp: "2026-07-02T00:00:00.000Z",
        from: "0x1111111111111111111111111111111111111111",
        to: "0x2222222222222222222222222222222222222222",
        valueEth: "1",
        isInbound: true
      }
    ]);

    const inbound = assessWalletAuthority({
      nativeBalanceWei: "1000000000000000000",
      transactionCount: 4,
      isContract: false,
      riskFlags: [],
      flowSummary: inboundFlow
    });
    expect(inbound.status).toBe("needs_verification");
    expect(inbound.outboundReady).toBe(false);
    expect(inbound.caveats).toContain("Recent flow is inbound-only; do not infer spend authority from deposits.");

    const contract = assessWalletAuthority({
      nativeBalanceWei: "1000000000000000000",
      transactionCount: 40,
      isContract: true,
      riskFlags: [],
      flowSummary: summarizeWalletFlow("0x2222222222222222222222222222222222222222", [])
    });
    expect(contract.status).toBe("contract_control_required");
    expect(contract.canLikelySign).toBe(false);
    expect(contract.outboundReady).toBe(false);
  });

  it("summarizes recent activity freshness with malformed timestamp accounting", () => {
    const recency = summarizeWalletRecency({
      now: new Date("2026-08-28T00:00:00.000Z"),
      recentTransactions: [
        {
          hash: "0x1",
          blockNumber: 1,
          timestamp: "2026-08-27T00:00:00.000Z",
          from: "0x1111111111111111111111111111111111111111",
          to: "0x2222222222222222222222222222222222222222",
          valueEth: "0.1",
          isInbound: true
        },
        {
          hash: "0x2",
          blockNumber: 2,
          timestamp: "not-a-date",
          from: "0x2222222222222222222222222222222222222222",
          to: "0x3333333333333333333333333333333333333333",
          valueEth: "0.2",
          isInbound: false
        }
      ]
    });

    expect(recency.tier).toBe("fresh");
    expect(recency.newestAgeDays).toBe(1);
    expect(recency.malformedTimestamps).toBe(1);
    expect(recency.digest).toContain("fresh; newest sampled tx 1 day old");
  });

  it("returns unknown recency when no parseable timestamps exist", () => {
    const recency = summarizeWalletRecency([]);

    expect(recency.tier).toBe("unknown");
    expect(recency.newestTimestamp).toBeNull();
    expect(recency.digest).toBe("no timestamped recent activity sample");
  });

  it("builds an agent-digestible wallet summary", () => {
    const digest = buildWalletAgentDigest({
      address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
      network: "base",
      nativeBalance: "1.25",
      nativeSymbol: "ETH",
      transactionCount: 12,
      activityTier: "active",
      isContract: false,
      tokenBalances: [{ symbol: "USDC", name: "USD Coin", contractAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", balance: "100", decimals: 6 }],
      recentTransactions: [],
      riskFlags: []
    });

    expect(digest).toContain("base EOA");
    expect(digest).toContain("12 txs (active)");
    expect(digest).toContain("USDC");
    expect(digest).toContain("Risk flags: none");
  });
});
