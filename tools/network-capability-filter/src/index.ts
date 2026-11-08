/**
 * tools/network-capability-filter — network-scoped capability gating for agent tool pools.
 *
 * Implements the capability scoping pattern from research/2026-05-27-coinbase-agentkit.md.
 * AgentKit's `supportsNetwork(networkId)` filter shows that most "tool not available"
 * errors are detectable at the capability layer, before any tool call fires.
 *
 * The bankr README states: "Callers should filter tool availability by network before
 * exposing this module to an agent." This module is that filter.
 *
 * Two entry points:
 *   filterByNetwork — pure function, no side effects
 *   CapabilityFilter — stateful class with optional observability
 */

import { randomUUID } from "node:crypto";
import type { JsonObject, ObservabilitySink } from "../../../observability/src/types.js";
import { nowIso } from "../../../observability/src/types.js";
import type {
  AgentKitAdapterOptions,
  AgentKitNetworkProvider,
  FilterResult,
  NetworkDefinition,
  NetworkScopedTool,
  PrunedTool,
  ValidationReport,
} from "./types.js";

export type {
  AgentKitAdapterOptions,
  AgentKitNetworkProvider,
  FilterResult,
  NetworkDefinition,
  NetworkScopedTool,
  PrunedTool,
  ValidationReport,
};

// ---------------------------------------------------------------------------
// Known networks + aliases
// ---------------------------------------------------------------------------

/**
 * Canonical network definitions for SoulForge examples and network-aware tools.
 *
 * Robinhood Chain currently exposes a public testnet. Metadata source:
 * https://chainid.network/chains.json (`Robinhood Chain Testnet`, chainId 46630).
 */
export const KNOWN_NETWORKS: readonly NetworkDefinition[] = [
  {
    id: "base",
    name: "Base",
    chainId: 8453,
    caip2: "eip155:8453",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://mainnet.base.org"],
    explorerUrls: ["https://basescan.org"],
    parent: "eip155:1",
  },
  {
    id: "base-sepolia",
    name: "Base Sepolia",
    chainId: 84532,
    caip2: "eip155:84532",
    nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://sepolia.base.org"],
    explorerUrls: ["https://sepolia.basescan.org"],
    parent: "eip155:11155111",
  },
  {
    id: "robinhood-testnet",
    name: "Robinhood Chain Testnet",
    chainId: 46630,
    caip2: "eip155:46630",
    nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://rpc.testnet.chain.robinhood.com/rpc"],
    explorerUrls: ["https://explorer.testnet.chain.robinhood.com"],
    parent: "eip155:11155111",
  },
] as const;

const NETWORK_ALIASES = new Map<string, string>();
for (const network of KNOWN_NETWORKS) {
  NETWORK_ALIASES.set(network.id, network.id);
  NETWORK_ALIASES.set(network.caip2, network.id);
  NETWORK_ALIASES.set(String(network.chainId), network.id);
  NETWORK_ALIASES.set(network.name.toLowerCase(), network.id);
}
NETWORK_ALIASES.set("rh-testnet", "robinhood-testnet");
NETWORK_ALIASES.set("robinhood-chain-testnet", "robinhood-testnet");

/** Convert a network alias, numeric chain id, or CAIP-2 id to SoulForge's canonical id. */
export function normalizeNetworkId(network: string): string {
  const key = network.trim().toLowerCase();
  return NETWORK_ALIASES.get(key) ?? key;
}

/** Return a known network definition by canonical id, alias, chain id, or CAIP-2 id. */
export function getKnownNetwork(network: string): NetworkDefinition | undefined {
  const normalized = normalizeNetworkId(network);
  return KNOWN_NETWORKS.find((candidate) => candidate.id === normalized);
}

// ---------------------------------------------------------------------------
// AgentKit provider adapter
// ---------------------------------------------------------------------------

function aliasesForProbe(network: string, options: Required<Omit<AgentKitAdapterOptions, "candidateNetworks">>): string[] {
  const normalized = normalizeNetworkId(network);
  const aliases = [normalized];
  const definition = getKnownNetwork(normalized);
  if (definition !== undefined) {
    if (options.probeCaip2) {
      aliases.push(definition.caip2);
    }
    if (options.probeChainId) {
      aliases.push(String(definition.chainId));
    }
  }
  return Array.from(new Set(aliases));
}

/**
 * Convert an AgentKit-style dynamic provider into SoulForge's static network
 * descriptor shape before calling filterByNetwork or exporting an MCP tool list.
 */
export function fromAgentKitProvider<T extends AgentKitNetworkProvider>(
  provider: T,
  options: AgentKitAdapterOptions = {}
): T & NetworkScopedTool {
  const resolvedOptions = {
    probeCaip2: options.probeCaip2 ?? true,
    probeChainId: options.probeChainId ?? true,
  };
  const candidates = options.candidateNetworks ?? KNOWN_NETWORKS.map((network) => network.id);
  const networks: string[] = [];

  for (const candidate of candidates) {
    const normalized = normalizeNetworkId(candidate);
    const supported = aliasesForProbe(normalized, resolvedOptions).some((alias) => provider.supportsNetwork(alias));
    if (supported && !networks.includes(normalized)) {
      networks.push(normalized);
    }
  }

  return { ...provider, networks };
}

/** Convert a list of AgentKit-style dynamic providers into network-scoped tools. */
export function fromAgentKitProviders<T extends AgentKitNetworkProvider>(
  providers: readonly T[],
  options: AgentKitAdapterOptions = {}
): Array<T & NetworkScopedTool> {
  return providers.map((provider) => fromAgentKitProvider(provider, options));
}

// ---------------------------------------------------------------------------
// Pure filter function
// ---------------------------------------------------------------------------

/**
 * Partition a tool pool into available and pruned sets for a given network.
 * No side effects — safe to call speculatively or in tests.
 *
 * @param tools - Pool of network-scoped tool descriptors
 * @param network - Current network ID, e.g. "base" or "base-sepolia"
 * @returns FilterResult with available tools and pruned entries with reasons
 */
export function filterByNetwork<T extends NetworkScopedTool>(
  tools: readonly T[],
  network: string
): FilterResult<T> {
  const normalizedNetwork = normalizeNetworkId(network);
  const available: T[] = [];
  const pruned: PrunedTool[] = [];

  for (const tool of tools) {
    const declaredNetworks = tool.networks.map((declaredNetwork) => normalizeNetworkId(declaredNetwork));
    if (declaredNetworks.includes(normalizedNetwork)) {
      available.push(tool);
    } else {
      const reason =
        tool.networks.length === 0
          ? `Tool "${tool.name}" declares no supported networks and will always be pruned`
          : `Tool "${tool.name}" does not support network "${normalizedNetwork}". Supported: ${tool.networks.join(", ")}`;
      pruned.push({ name: tool.name, declaredNetworks: tool.networks, reason });
    }
  }

  return { network: normalizedNetwork, available, pruned };
}

// ---------------------------------------------------------------------------
// Stateful capability filter (with optional observability)
// ---------------------------------------------------------------------------

/**
 * Wraps a fixed tool pool and gates dispatch by network.
 * Emits an observability event whenever tools are pruned so the gap is traceable.
 *
 * Usage:
 *   const filter = new CapabilityFilter(allTools, obsSink);
 *   const tools = filter.availableFor("base-sepolia");
 *   // tools never includes deployToken — it's base-only
 */
export class CapabilityFilter<T extends NetworkScopedTool> {
  constructor(
    private readonly tools: readonly T[],
    private readonly obs?: ObservabilitySink | undefined
  ) {}

  /**
   * Filter the pool to the given network.
   * Emits a "capability_filter" obs event when pruning occurs.
   */
  forNetwork(network: string): FilterResult<T> {
    const result = filterByNetwork(this.tools, network);

    if (this.obs !== undefined && result.pruned.length > 0) {
      this.obs.emit({
        trace_id: randomUUID(),
        kind: "tool_call",
        name: "capability_filter",
        ok: true,
        at: nowIso(),
        attributes: {
          network,
          available_count: result.available.length,
          pruned_count: result.pruned.length,
          pruned_names: result.pruned.map((p) => p.name),
          pruned_reasons: result.pruned.map((p) => p.reason),
        } satisfies JsonObject,
      });
    }

    return result;
  }

  /** Shorthand: return only the available tools for a network. */
  availableFor(network: string): T[] {
    return this.forNetwork(network).available;
  }

  /**
   * Validate the registered tool pool.
   * Surfaces ambiguous or unknown declarations before the pool is exposed.
   */
  validate(): ValidationReport {
    const issues: string[] = [];
    const names = new Set<string>();
    for (const tool of this.tools) {
      if (names.has(tool.name)) {
        issues.push(`Tool "${tool.name}" is declared more than once — capability lookup is ambiguous`);
      }
      names.add(tool.name);
      if (tool.networks.length === 0) {
        issues.push(
          `Tool "${tool.name}" has an empty networks array — it will be pruned from every network`
        );
      }
      for (const declaredNetwork of tool.networks) {
        if (getKnownNetwork(declaredNetwork) === undefined) {
          issues.push(
            `Tool "${tool.name}" declares unknown network "${declaredNetwork}" — use a canonical id, chain id, or CAIP-2 alias`
          );
        }
      }
    }
    return { valid: issues.length === 0, issues };
  }

  /** All tools in the pool, unfiltered. */
  all(): readonly T[] {
    return this.tools;
  }
}
