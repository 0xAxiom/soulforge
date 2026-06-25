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
  FilterResult,
  NetworkScopedTool,
  PrunedTool,
  ValidationReport,
} from "./types.js";

export type { FilterResult, NetworkScopedTool, PrunedTool, ValidationReport };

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
  const available: T[] = [];
  const pruned: PrunedTool[] = [];

  for (const tool of tools) {
    if (tool.networks.includes(network)) {
      available.push(tool);
    } else {
      const reason =
        tool.networks.length === 0
          ? `Tool "${tool.name}" declares no supported networks and will always be pruned`
          : `Tool "${tool.name}" does not support network "${network}". Supported: ${tool.networks.join(", ")}`;
      pruned.push({ name: tool.name, declaredNetworks: tool.networks, reason });
    }
  }

  return { network, available, pruned };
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
   * Surfaces tools with empty networks arrays that will always be pruned.
   */
  validate(): ValidationReport {
    const issues: string[] = [];
    for (const tool of this.tools) {
      if (tool.networks.length === 0) {
        issues.push(
          `Tool "${tool.name}" has an empty networks array — it will be pruned from every network`
        );
      }
    }
    return { valid: issues.length === 0, issues };
  }

  /** All tools in the pool, unfiltered. */
  all(): readonly T[] {
    return this.tools;
  }
}
