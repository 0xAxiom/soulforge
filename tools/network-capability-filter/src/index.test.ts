import { describe, expect, it } from "vitest";
import { filterByNetwork, getKnownNetwork, normalizeNetworkId } from "./index.js";

const tools = [
  { name: "base-payments", networks: ["base", "base-sepolia"] },
  { name: "robinhood-testnet-wallet", networks: ["robinhood-testnet"] },
  { name: "rh-caip-tool", networks: ["eip155:46630"] },
] as const;

describe("Robinhood Chain network support", () => {
  it("normalizes Robinhood Chain Testnet aliases to the canonical network id", () => {
    expect(normalizeNetworkId("robinhood-testnet")).toBe("robinhood-testnet");
    expect(normalizeNetworkId("rh-testnet")).toBe("robinhood-testnet");
    expect(normalizeNetworkId("eip155:46630")).toBe("robinhood-testnet");
    expect(normalizeNetworkId("46630")).toBe("robinhood-testnet");
  });

  it("exposes Robinhood Chain Testnet metadata for wallet and RPC configuration", () => {
    expect(getKnownNetwork("rh-testnet")).toEqual({
      id: "robinhood-testnet",
      name: "Robinhood Chain Testnet",
      chainId: 46630,
      caip2: "eip155:46630",
      nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: ["https://rpc.testnet.chain.robinhood.com/rpc"],
      explorerUrls: ["https://explorer.testnet.chain.robinhood.com"],
      parent: "eip155:11155111",
    });
  });

  it("matches tools declared with either canonical Robinhood id or CAIP-2 id", () => {
    const result = filterByNetwork(tools, "rh-testnet");

    expect(result.network).toBe("robinhood-testnet");
    expect(result.available.map((tool) => tool.name)).toEqual([
      "robinhood-testnet-wallet",
      "rh-caip-tool",
    ]);
    expect(result.pruned.map((tool) => tool.name)).toEqual(["base-payments"]);
  });
});
