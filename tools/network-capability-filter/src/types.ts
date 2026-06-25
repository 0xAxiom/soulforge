/**
 * tools/network-capability-filter — type definitions.
 *
 * Implements the capability scoping pattern from research/2026-05-27-coinbase-agentkit.md:
 * "Tools should declare networks: ['base', 'base-sepolia'] alongside their input schema.
 * Dispatchers can filter before calling, preventing silent no-ops when a tool isn't
 * available on the current chain."
 */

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
