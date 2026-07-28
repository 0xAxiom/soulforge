/**
 * tools/network-capability-filter — type definitions.
 *
 * Implements the capability scoping pattern from research/2026-05-27-coinbase-agentkit.md:
 * "Tools should declare networks: ['base', 'base-sepolia'] alongside their input schema.
 * Dispatchers can filter before calling, preventing silent no-ops when a tool isn't
 * available on the current chain."
 */

/** Known EVM network metadata used by SoulForge network-aware tools. */
export interface NetworkDefinition {
  /** Canonical SoulForge network id, e.g. "base" or "robinhood-testnet". */
  readonly id: string;
  readonly name: string;
  readonly chainId: number;
  /** CAIP-2 chain id for cross-tool compatibility. */
  readonly caip2: string;
  readonly nativeCurrency: {
    readonly name: string;
    readonly symbol: string;
    readonly decimals: number;
  };
  readonly rpcUrls: readonly string[];
  readonly explorerUrls: readonly string[];
  /** Optional parent chain CAIP-2 id for L2s and appchains. */
  readonly parent?: string | undefined;
}

/**
 * A tool descriptor annotated with the network IDs it supports.
 * Extend or compose this with your tool's own input/output schema.
 */
export interface NetworkScopedTool {
  readonly name: string;
  readonly description?: string | undefined;
  /** Network IDs this tool supports. Empty array = never available. */
  readonly networks: readonly string[];
}

/** AgentKit-style dynamic tool descriptor. */
export interface AgentKitNetworkProvider {
  readonly name: string;
  readonly description?: string | undefined;
  /**
   * Return true when this provider can run on the supplied network alias,
   * chain id string, or CAIP-2 id.
   */
  supportsNetwork(network: string): boolean;
}

/** Options for converting dynamic provider capabilities into static tool scope. */
export interface AgentKitAdapterOptions {
  /** Candidate networks to probe. Defaults to SoulForge known network ids. */
  readonly candidateNetworks?: readonly string[];
  /** Also probe CAIP-2 aliases for known networks. Defaults to true. */
  readonly probeCaip2?: boolean | undefined;
  /** Also probe decimal chain-id aliases for known networks. Defaults to true. */
  readonly probeChainId?: boolean | undefined;
}

/** A tool that was filtered out, with the reason why. */
export interface PrunedTool {
  readonly name: string;
  readonly declaredNetworks: readonly string[];
  readonly reason: string;
}

/** Result of filtering a tool pool to a single network. */
export interface FilterResult<T extends NetworkScopedTool> {
  readonly network: string;
  readonly available: T[];
  readonly pruned: PrunedTool[];
}

/** Report from validate() — surfaces tools that will always be pruned. */
export interface ValidationReport {
  readonly valid: boolean;
  readonly issues: string[];
}
