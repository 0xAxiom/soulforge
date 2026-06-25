import { filterByNetwork } from "../../../../tools/network-capability-filter/src/index.js";
import type { NetworkScopedTool, PrunedTool } from "../../../../tools/network-capability-filter/src/index.js";

// ── network_filter ────────────────────────────────────────────────────────────

export interface ToolDescriptorInput {
  name: string;
  description?: string;
  networks: string[];
}

export interface NetworkFilterInput {
  tools: ToolDescriptorInput[];
  network: string;
}

export interface NetworkFilterOutput {
  network: string;
  available: ToolDescriptorInput[];
  pruned: PrunedTool[];
  available_count: number;
  pruned_count: number;
}

/**
 * Partitions a tool pool into available and pruned sets for the given network.
 * Deterministic — no side effects, safe to call speculatively.
 */
export function networkFilter(input: NetworkFilterInput): NetworkFilterOutput {
  if (!input.network || typeof input.network !== "string") {
    throw new Error("network must be a non-empty string (e.g. 'base' or 'base-sepolia')");
  }
  if (!Array.isArray(input.tools)) {
    throw new Error("tools must be an array of { name, networks[] } descriptors");
  }

  const tools = input.tools as NetworkScopedTool[];
  const result = filterByNetwork(tools, input.network);

  return {
    network: result.network,
    available: result.available as ToolDescriptorInput[],
    pruned: result.pruned,
    available_count: result.available.length,
    pruned_count: result.pruned.length,
  };
}
