/**
 * tools/registry-scanner — discover ERC-8257 tools accessible to an agent address.
 *
 * Higher-level tool built on top of tool-registry primitives.
 * Given an agent wallet address, scans the ERC-8257 registry on Base and
 * returns a structured manifest of callable tools with access status.
 *
 * Suitable for agent self-discovery: "what tools can I call right now?"
 * Output includes a formatForAgent() helper that renders the tool list as
 * a compact text block ready for context injection into a system prompt or turn.
 *
 * Build idea from soulforge cron prompt: "registry-scanner (discovers ERC-8257 tools for an agent)"
 * Informed by Haystack's SuperComponent insight: an endpoint should be callable
 * as a tool, with typed inputs/outputs visible to the caller before invocation.
 *
 * No external deps beyond tool-registry (which uses raw JSON-RPC).
 * All operations are read-only.
 *
 * Usage:
 *   import { scanAccessibleTools, formatForAgent } from "./tools/registry-scanner/src/index.js";
 *   const result = await scanAccessibleTools("0xYourAgent...", { network: "base" });
 *   const block = formatForAgent(result);
 *   // inject `block` into agent system prompt
 */

import {
  scanTools,
  checkAccess,
  fetchManifest,
  ZERO_ADDRESS,
} from "../../tool-registry/src/index.js";
import type { Network, ToolManifest } from "../../tool-registry/src/index.js";

export type { Network };

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ScanOptions {
  /** Target network. Default: "base" */
  readonly network?: Network;
  /**
   * Check ERC-8257 access predicates per tool (requires one RPC call per tool).
   * When false, all tools are returned as accessible (useful for anonymous enumeration).
   * Default: true
   */
  readonly checkAccess?: boolean;
  /**
   * Fetch and parse IPFS/HTTPS manifests for accessible tools.
   * Adds latency but provides name/description/endpoint/pricing.
   * Default: true
   */
  readonly fetchManifests?: boolean;
  /**
   * Cap the number of tools scanned. Useful for large registries in dev.
   * Default: no limit (scans all registered tools)
   */
  readonly maxTools?: number;
  /** Batch size for concurrent RPC calls. Default: 3 */
  readonly batchSize?: number;
}

export interface ScannedTool {
  /** Onchain tool ID (1-indexed, assigned by registry at registration). */
  readonly toolId: number;
  /** Creator/owner address — the agent or team that registered this tool. */
  readonly creator: string;
  /** URI where the JSON manifest is hosted (IPFS or HTTPS). */
  readonly metadataURI: string;
  /**
   * Whether the agent has access per the ERC-8257 predicate.
   * - true: predicate granted access (or no predicate = open)
   * - false: predicate explicitly denied access
   * - null: access check was skipped (checkAccess: false option)
   */
  readonly accessGranted: boolean | null;
  /**
   * Parsed manifest, if fetchManifests is true and metadataURI resolved.
   * null when manifest fetch failed or was skipped.
   */
  readonly manifest: ToolManifest | null;
}

export interface ScanResult {
  /** The agent address scanned for. */
  readonly agentAddress: string;
  readonly network: Network;
  /** Total tools registered in the registry at scan time. */
  readonly registryToolCount: number;
  /** Tools the agent can call (accessGranted = true or null). */
  readonly accessible: readonly ScannedTool[];
  /** Count of tools with accessGranted = false. */
  readonly inaccessibleCount: number;
  /** Non-fatal errors encountered (per-tool access check or manifest fetch failures). */
  readonly errors: readonly string[];
  /** ISO timestamp of scan. */
  readonly scannedAt: string;
}

// ─── Scanner ─────────────────────────────────────────────────────────────────

/**
 * Scan the ERC-8257 registry and return all tools accessible to agentAddress.
 *
 * Open tools (no predicate / ZERO_ADDRESS) are always included without an
 * extra RPC call. For gated tools, calls `tryHasAccess` on the registry.
 *
 * @param agentAddress - Wallet address of the agent (0x-prefixed, 42 chars)
 * @param options - Scan configuration
 */
export async function scanAccessibleTools(
  agentAddress: string,
  options: ScanOptions = {},
): Promise<ScanResult> {
  const {
    network = "base",
    checkAccess: doCheckAccess = true,
    fetchManifests = true,
    maxTools,
    batchSize = 3,
  } = options;

  const errors: string[] = [];

  // Step 1: fetch all tool configs from registry (no manifests yet)
  const { state, tools: rawTools } = await scanTools(network, {
    fetchManifests: false,
    batchSize,
  });

  const allTools = maxTools != null ? rawTools.slice(0, maxTools) : rawTools;
  const registryToolCount = state.toolCount;

  // Step 2: determine access + fetch manifests, in batches
  const accessible: ScannedTool[] = [];
  let inaccessibleCount = 0;

  for (let i = 0; i < allTools.length; i += batchSize) {
    const batch = allTools.slice(i, i + batchSize);
    const batchResults = await Promise.allSettled(
      batch.map(async (tool) => {
        // Determine access
        let accessGranted: boolean | null = null;

        if (doCheckAccess) {
          // Open tools (no predicate) — skip the RPC call
          if (tool.accessPredicate === ZERO_ADDRESS) {
            accessGranted = true;
          } else {
            try {
              const result = await checkAccess(tool.toolId, agentAddress, network);
              if (!result.supported) {
                // Predicate doesn't implement tryHasAccess — treat as open
                accessGranted = true;
              } else {
                accessGranted = result.granted;
              }
            } catch (err) {
              errors.push(
                `Tool #${tool.toolId}: access check failed — ${String(err)}`,
              );
              // On RPC error: include the tool (fail-open for discovery)
              accessGranted = null;
            }
          }
        }

        // Fetch manifest only for accessible (or unchecked) tools
        let manifest: ToolManifest | null = null;
        const shouldFetch =
          fetchManifests &&
          tool.metadataURI.length > 0 &&
          accessGranted !== false;

        if (shouldFetch) {
          try {
            manifest = await fetchManifest(tool.metadataURI);
          } catch (err) {
            errors.push(
              `Tool #${tool.toolId}: manifest fetch failed — ${String(err)}`,
            );
          }
        }

        return {
          toolId: tool.toolId,
          creator: tool.creator,
          metadataURI: tool.metadataURI,
          accessGranted,
          manifest,
        } satisfies ScannedTool;
      }),
    );

    for (const result of batchResults) {
      if (result.status === "fulfilled") {
        if (result.value.accessGranted === false) {
          inaccessibleCount++;
        } else {
          accessible.push(result.value);
        }
      } else {
        errors.push(`Scan batch error: ${String(result.reason)}`);
      }
    }
  }

  return {
    agentAddress,
    network,
    registryToolCount,
    accessible,
    inaccessibleCount,
    errors,
    scannedAt: new Date().toISOString(),
  };
}

// ─── Agent-digestible formatter ───────────────────────────────────────────────

/**
 * Format a ScanResult as a compact text block for LLM context injection.
 *
 * Produces a structured plain-text summary the agent can use to understand
 * which tools are available, what they do, and how to call them.
 *
 * Example output:
 *   ERC-8257 tools available to 0xef2c...1c75 on base
 *   (7 accessible · 25 gated · 32 registered)
 *
 *   #12 wallet-profiler — Read onchain history for any wallet address.
 *       endpoint: https://agentic.clawbots.org/api/wallet-profiler
 *       price: 0.10 USDC per call
 *       tags: wallet, base, onchain
 */
export function formatForAgent(result: ScanResult): string {
  const addr = truncateAddress(result.agentAddress);
  const lines: string[] = [
    `ERC-8257 tools available to ${addr} on ${result.network}`,
    `(${result.accessible.length} accessible · ${result.inaccessibleCount} gated · ${result.registryToolCount} registered)`,
    "",
  ];

  if (result.accessible.length === 0) {
    lines.push("No accessible tools found.");
  }

  for (const tool of result.accessible) {
    const name = tool.manifest?.name ?? `tool-${tool.toolId}`;
    const desc = tool.manifest?.description ?? "(no description — fetch manifest for details)";

    lines.push(`#${tool.toolId} ${name} — ${desc}`);

    if (tool.manifest?.endpoint) {
      lines.push(`    endpoint: ${tool.manifest.endpoint}`);
    }

    const pricing = tool.manifest?.pricing;
    if (pricing != null && !Array.isArray(pricing) && pricing.x402 != null) {
      lines.push(`    price: ${pricing.x402.usdc} USDC per call`);
    }

    if (
      tool.manifest?.tags != null &&
      Array.isArray(tool.manifest.tags) &&
      tool.manifest.tags.length > 0
    ) {
      lines.push(`    tags: ${tool.manifest.tags.join(", ")}`);
    }

    // If no manifest, show the URI so the agent can fetch it
    if (!tool.manifest && tool.metadataURI) {
      lines.push(`    manifest: ${tool.metadataURI}`);
    }

    lines.push("");
  }

  if (result.errors.length > 0) {
    lines.push(`Scan warnings (${result.errors.length}):`);
    const shown = result.errors.slice(0, 5);
    for (const err of shown) {
      lines.push(`  • ${err}`);
    }
    if (result.errors.length > 5) {
      lines.push(`  • ... and ${result.errors.length - 5} more`);
    }
  }

  return lines.join("\n").trimEnd();
}

// ─── Summary helper ───────────────────────────────────────────────────────────

/**
 * Compact summary of a scan result — suitable for observability logging or
 * status checks without the full tool list.
 */
export function summarizeScan(result: ScanResult): {
  readonly agentAddress: string;
  readonly network: string;
  readonly accessible: number;
  readonly inaccessible: number;
  readonly registryTotal: number;
  readonly errors: number;
  readonly scannedAt: string;
} {
  return {
    agentAddress: result.agentAddress,
    network: result.network,
    accessible: result.accessible.length,
    inaccessible: result.inaccessibleCount,
    registryTotal: result.registryToolCount,
    errors: result.errors.length,
    scannedAt: result.scannedAt,
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function truncateAddress(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}
