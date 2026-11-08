import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CapabilityFilter,
  filterByNetwork,
  fromAgentKitProvider,
  fromAgentKitProviders,
  getKnownNetwork,
  normalizeNetworkId,
} from "./index.js";

const tools = [
  { name: "base-payments", networks: ["base", "base-sepolia"] },
  { name: "robinhood-testnet-wallet", networks: ["robinhood-testnet"] },
  { name: "rh-caip-tool", networks: ["eip155:46630"] },
] as const;

const moduleDir = dirname(fileURLToPath(import.meta.url));
const readme = readFileSync(resolve(moduleDir, "../README.md"), "utf8");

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

describe("AgentKit provider adapter", () => {
  it("converts dynamic supportsNetwork providers into static network-scoped tools", () => {
    const provider = {
      name: "agentkit-base-action",
      supportsNetwork: (network: string) => network === "base" || network === "eip155:8453",
    };

    const tool = fromAgentKitProvider(provider);
    expect(tool.networks).toEqual(["base"]);

    const result = filterByNetwork([tool], "8453");
    expect(result.available.map((candidate) => candidate.name)).toEqual(["agentkit-base-action"]);
  });

  it("keeps unsupported dynamic providers out of MCP-visible tool lists", () => {
    const providers = fromAgentKitProviders([
      { name: "base-wallet", supportsNetwork: (network: string) => network === "base" },
      { name: "ethereum-wallet", supportsNetwork: (network: string) => network === "eip155:1" },
    ]);

    const result = filterByNetwork(providers, "base-sepolia");

    expect(result.available).toEqual([]);
    expect(result.pruned.map((candidate) => candidate.name)).toEqual(["base-wallet", "ethereum-wallet"]);
  });

  it("documents that getMcpTools only sees the already-pruned provider set", () => {
    expect(readme).toContain("before `getMcpTools(agentKit)`");
    expect(readme).toContain("tools/list` only sees the already-pruned provider set");
    expect(readme.indexOf("filterByNetwork(networkScopedProviders, \"eip155:8453\")")).toBeLessThan(
      readme.lastIndexOf("getMcpTools(agentKit)")
    );
  });
});

describe("capability pool validation", () => {
  it("rejects duplicate names and unknown network declarations before dispatch", () => {
    const report = new CapabilityFilter([
      { name: "duplicate", networks: ["base"] },
      { name: "duplicate", networks: ["not-a-real-network"] },
      { name: "empty", networks: [] },
    ]).validate();

    expect(report.valid).toBe(false);
    expect(report.issues).toEqual([
      'Tool "duplicate" is declared more than once — capability lookup is ambiguous',
      'Tool "duplicate" declares unknown network "not-a-real-network" — use a canonical id, chain id, or CAIP-2 alias',
      'Tool "empty" has an empty networks array — it will be pruned from every network',
    ]);
  });
});
