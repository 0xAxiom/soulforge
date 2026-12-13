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

import { createHash } from "node:crypto";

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

export interface ToolBriefOptions {
  /** Plain-language task the agent wants to accomplish. Used for deterministic keyword/tag matching. */
  readonly task?: string;
  /** Tags that must be present on a manifest when supplied. */
  readonly requiredTags?: readonly string[];
  /** Tags that boost ranking when present. */
  readonly preferredTags?: readonly string[];
  /** Maximum x402 price, in USDC, the agent is allowed to consider. */
  readonly maxPriceUsdc?: number;
  /** Require a manifest-declared input schema before the tool can be recommended. */
  readonly requireInputSchema?: boolean;
  /** Require a manifest-declared output schema before the tool can be recommended. */
  readonly requireOutputSchema?: boolean;
  /** Maximum tools to include in the brief. Default: 5 */
  readonly limit?: number;
}

export interface ToolBriefCandidate {
  readonly tool: ScannedTool;
  readonly score: number;
  readonly matchedTerms: readonly string[];
  readonly warnings: readonly string[];
  readonly estimatedPriceUsdc: number | null;
}

export interface ToolBrief {
  readonly agentAddress: string;
  readonly network: Network;
  readonly task: string | null;
  readonly candidates: readonly ToolBriefCandidate[];
  readonly skipped: readonly string[];
  readonly generatedAt: string;
}

export interface ToolInvocationPlanOptions {
  /** Select a specific candidate by onchain tool id. Defaults to the top-ranked brief candidate. */
  readonly toolId?: number;
  /** Require a manifest endpoint before an invocation plan can be emitted. Default: true */
  readonly requireEndpoint?: boolean;
  /** Require a manifest input schema before an invocation plan can be emitted. Default: true */
  readonly requireInputSchema?: boolean;
  /** Require a manifest output schema before an invocation plan can be emitted. Default: false */
  readonly requireOutputSchema?: boolean;
}

export interface ToolInvocationPlan {
  readonly toolId: number;
  readonly name: string;
  readonly endpoint: string | null;
  readonly method: "POST";
  readonly network: Network;
  readonly agentAddress: string;
  readonly inputSchema: Record<string, unknown> | null;
  readonly outputSchema: Record<string, unknown> | null;
  readonly estimatedPriceUsdc: number | null;
  readonly requiresX402Receipt: boolean;
  readonly warnings: readonly string[];
  readonly ready: boolean;
}

export interface ToolInvocationInputIssue {
  readonly code:
    | "plan_not_ready"
    | "input_schema_missing"
    | "input_not_object"
    | "required_field_missing"
    | "field_type_mismatch"
    | "unsupported_schema_type";
  readonly path: string;
  readonly message: string;
}

export interface ToolInvocationInputReport {
  readonly ok: boolean;
  readonly toolId: number;
  readonly toolName: string;
  readonly issueCount: number;
  readonly issues: readonly ToolInvocationInputIssue[];
}

export interface ToolInvocationReceipt {
  /** Stable replay identifier for this planned invocation boundary. */
  readonly receiptId: string;
  readonly toolId: number;
  readonly toolName: string;
  readonly network: Network;
  readonly agentAddress: string;
  readonly method: "POST";
  readonly endpoint: string | null;
  readonly ready: boolean;
  readonly inputOk: boolean;
  readonly inputHash: string;
  readonly inputSchemaHash: string | null;
  readonly outputSchemaHash: string | null;
  readonly requiresX402Receipt: boolean;
  readonly estimatedPriceUsdc: number | null;
  readonly idempotencyKey: string;
  readonly warnings: readonly string[];
  readonly issues: readonly ToolInvocationInputIssue[];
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
                `Tool #${String(tool.toolId)}: access check failed — ${String(err)}`,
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
              `Tool #${String(tool.toolId)}: manifest fetch failed — ${String(err)}`,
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
    `(${String(result.accessible.length)} accessible · ${String(result.inaccessibleCount)} gated · ${String(result.registryToolCount)} registered)`,
    "",
  ];

  if (result.accessible.length === 0) {
    lines.push("No accessible tools found.");
  }

  for (const tool of result.accessible) {
    const name = tool.manifest?.name ?? `tool-${String(tool.toolId)}`;
    const desc = tool.manifest?.description ?? "(no description — fetch manifest for details)";

    lines.push(`#${String(tool.toolId)} ${name} — ${desc}`);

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
    lines.push(`Scan warnings (${String(result.errors.length)}):`);
    const shown = result.errors.slice(0, 5);
    for (const err of shown) {
      lines.push(`  • ${err}`);
    }
    if (result.errors.length > 5) {
      lines.push(`  • ... and ${String(result.errors.length - 5)} more`);
    }
  }

  return lines.join("\n").trimEnd();
}

// ─── Task-focused tool brief ─────────────────────────────────────────────────

/**
 * Rank accessible tools for a specific task and return an agent-digestible brief.
 *
 * This is intentionally deterministic and side-effect free: callers can scan once,
 * then build several task-specific briefs from the same onchain registry snapshot.
 */
export function createToolBrief(
  result: ScanResult,
  options: ToolBriefOptions = {},
): ToolBrief {
  const taskTerms = tokenize(options.task ?? "");
  const requiredTags = normalizeList(options.requiredTags ?? []);
  const preferredTags = normalizeList(options.preferredTags ?? []);
  const limit = options.limit ?? 5;
  const skipped: string[] = [];

  const candidates: ToolBriefCandidate[] = [];

  for (const tool of result.accessible) {
    const manifest = tool.manifest;
    const name = manifest?.name ?? `tool-${String(tool.toolId)}`;
    const tags = normalizeList(manifest?.tags ?? []);
    const textTerms = new Set([
      ...tokenize(name),
      ...tokenize(manifest?.description ?? ""),
      ...tags,
      ...tokenize(manifest?.category ?? ""),
    ]);

    const missingRequired = requiredTags.filter((tag) => !tags.includes(tag));
    if (missingRequired.length > 0) {
      skipped.push(
        `#${String(tool.toolId)} ${name}: missing required tags ${missingRequired.join(", ")}`,
      );
      continue;
    }

    const estimatedPriceUsdc = getX402PriceUsdc(manifest);
    if (
      options.maxPriceUsdc != null &&
      estimatedPriceUsdc != null &&
      estimatedPriceUsdc > options.maxPriceUsdc
    ) {
      skipped.push(
        `#${String(tool.toolId)} ${name}: price ${String(estimatedPriceUsdc)} USDC exceeds cap ${String(options.maxPriceUsdc)}`,
      );
      continue;
    }

    if (options.requireInputSchema === true && !hasSchema(manifest?.inputs)) {
      skipped.push(`#${String(tool.toolId)} ${name}: missing input schema`);
      continue;
    }

    if (options.requireOutputSchema === true && !hasSchema(manifest?.outputs)) {
      skipped.push(`#${String(tool.toolId)} ${name}: missing output schema`);
      continue;
    }

    const matchedTerms = unique([
      ...taskTerms.filter((term) => textTerms.has(term)),
      ...preferredTags.filter((tag) => tags.includes(tag)),
    ]);

    const warnings: string[] = [];
    if (manifest == null) warnings.push("manifest_missing");
    if (manifest?.endpoint == null) warnings.push("endpoint_missing");
    if (estimatedPriceUsdc == null) warnings.push("price_unknown");
    if (manifest != null && !hasSchema(manifest.inputs)) warnings.push("input_schema_missing");
    if (manifest != null && !hasSchema(manifest.outputs)) warnings.push("output_schema_missing");
    if (tool.accessGranted == null) warnings.push("access_unchecked_or_unknown");

    const score =
      matchedTerms.length * 4 +
      requiredTags.length * 3 +
      (manifest?.endpoint != null ? 2 : 0) +
      (estimatedPriceUsdc != null ? 1 : 0) -
      warnings.length;

    candidates.push({
      tool,
      score,
      matchedTerms,
      warnings,
      estimatedPriceUsdc,
    });
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.tool.toolId - b.tool.toolId;
  });

  return {
    agentAddress: result.agentAddress,
    network: result.network,
    task: options.task ?? null,
    candidates: candidates.slice(0, Math.max(0, limit)),
    skipped,
    generatedAt: new Date().toISOString(),
  };
}

/** Render a task-focused ToolBrief as a compact prompt block. */
export function formatToolBrief(brief: ToolBrief): string {
  const addr = truncateAddress(brief.agentAddress);
  const lines: string[] = [
    `ERC-8257 tool brief for ${addr} on ${brief.network}`,
    brief.task != null ? `task: ${brief.task}` : "task: (not provided)",
    `candidates: ${String(brief.candidates.length)}`,
    "",
  ];

  if (brief.candidates.length === 0) {
    lines.push("No matching accessible tools found.");
  }

  for (const candidate of brief.candidates) {
    const { tool } = candidate;
    const manifest = tool.manifest;
    const name = manifest?.name ?? `tool-${String(tool.toolId)}`;
    lines.push(`#${String(tool.toolId)} ${name} (score ${String(candidate.score)})`);
    if (manifest?.description != null) lines.push(`    does: ${manifest.description}`);
    if (manifest?.endpoint != null) lines.push(`    endpoint: ${manifest.endpoint}`);
    if (candidate.estimatedPriceUsdc != null) {
      lines.push(`    price_usdc: ${String(candidate.estimatedPriceUsdc)}`);
    }
    if (candidate.matchedTerms.length > 0) {
      lines.push(`    matched: ${candidate.matchedTerms.join(", ")}`);
    }
    if (candidate.warnings.length > 0) {
      lines.push(`    warnings: ${candidate.warnings.join(", ")}`);
    }
    lines.push("");
  }

  if (brief.skipped.length > 0) {
    lines.push(`Skipped (${String(brief.skipped.length)}):`);
    for (const reason of brief.skipped.slice(0, 5)) {
      lines.push(`  • ${reason}`);
    }
    if (brief.skipped.length > 5) {
      lines.push(`  • ... and ${String(brief.skipped.length - 5)} more`);
    }
  }

  return lines.join("\n").trimEnd();
}

/**
 * Convert a ranked tool brief into the smallest executable invocation contract.
 *
 * This does not call the endpoint. It gives the next agent step enough typed
 * information to decide whether it is safe to invoke: endpoint, schemas, price,
 * x402 receipt expectation, and readiness warnings.
 */
export function createToolInvocationPlan(
  brief: ToolBrief,
  options: ToolInvocationPlanOptions = {},
): ToolInvocationPlan {
  const candidate = selectInvocationCandidate(brief, options.toolId);
  if (candidate == null) {
    const selected = options.toolId == null ? "top candidate" : `tool #${String(options.toolId)}`;
    throw new Error(`Cannot create invocation plan: ${selected} is not in the brief`);
  }

  const { tool } = candidate;
  const manifest = tool.manifest;
  const endpoint = manifest?.endpoint ?? null;
  const inputSchema = hasSchema(manifest?.inputs) ? manifest?.inputs ?? null : null;
  const outputSchema = hasSchema(manifest?.outputs) ? manifest?.outputs ?? null : null;
  const warnings = new Set<string>(candidate.warnings);
  const estimatedPriceUsdc = getX402PriceUsdc(manifest);
  const requiresX402Receipt = estimatedPriceUsdc != null && estimatedPriceUsdc > 0;

  const requireEndpoint = options.requireEndpoint ?? true;
  const requireInputSchema = options.requireInputSchema ?? true;
  const requireOutputSchema = options.requireOutputSchema ?? false;

  if (requireEndpoint && endpoint == null) warnings.add("endpoint_required_missing");
  if (requireInputSchema && inputSchema == null) warnings.add("input_schema_required_missing");
  if (requireOutputSchema && outputSchema == null) warnings.add("output_schema_required_missing");
  if (requiresX402Receipt) warnings.add("x402_receipt_required_before_business_logic");

  return {
    toolId: tool.toolId,
    name: manifest?.name ?? `tool-${String(tool.toolId)}`,
    endpoint,
    method: "POST",
    network: brief.network,
    agentAddress: brief.agentAddress,
    inputSchema,
    outputSchema,
    estimatedPriceUsdc,
    requiresX402Receipt,
    warnings: Array.from(warnings),
    ready:
      (!requireEndpoint || endpoint != null) &&
      (!requireInputSchema || inputSchema != null) &&
      (!requireOutputSchema || outputSchema != null),
  };
}

export function formatToolInvocationPlan(plan: ToolInvocationPlan): string {
  const lines = [
    `ERC-8257 invocation plan for #${String(plan.toolId)} ${plan.name}`,
    `ready: ${String(plan.ready)}`,
    `method: ${plan.method}`,
    `endpoint: ${plan.endpoint ?? "(missing)"}`,
    `network: ${plan.network}`,
    `agent: ${truncateAddress(plan.agentAddress)}`,
    `price_usdc: ${plan.estimatedPriceUsdc == null ? "unknown" : String(plan.estimatedPriceUsdc)}`,
    `requires_x402_receipt: ${String(plan.requiresX402Receipt)}`,
    `input_schema: ${plan.inputSchema == null ? "missing" : "present"}`,
    `output_schema: ${plan.outputSchema == null ? "missing" : "present"}`,
  ];

  if (plan.warnings.length > 0) {
    lines.push("warnings:");
    for (const warning of plan.warnings) {
      lines.push(`  • ${warning}`);
    }
  }

  return lines.join("\n");
}

/**
 * Preflight caller input against a selected invocation plan's JSON-schema-lite contract.
 *
 * This intentionally supports the simple schema subset used by ERC-8257 tool
 * manifests (`type`, `required`, object `properties`, and array `items`) without executing the
 * endpoint or importing a full validator. The endpoint remains responsible for
 * full Zod/JSON Schema validation before business logic.
 */
export function validateToolInvocationInput(
  plan: ToolInvocationPlan,
  input: unknown,
): ToolInvocationInputReport {
  const issues: ToolInvocationInputIssue[] = [];

  if (!plan.ready) {
    issues.push({
      code: "plan_not_ready",
      path: "$",
      message: "Invocation plan is not ready; fix endpoint/schema requirements before validating input",
    });
  }

  if (plan.inputSchema == null) {
    issues.push({
      code: "input_schema_missing",
      path: "$",
      message: "Invocation plan has no input schema to validate against",
    });
    return inputReport(plan, issues);
  }

  validateValueAgainstSchema(plan.inputSchema, input, "$", issues);
  return inputReport(plan, issues);
}

export function createToolInvocationReceipt(
  plan: ToolInvocationPlan,
  input: unknown,
  report: ToolInvocationInputReport = validateToolInvocationInput(plan, input),
): ToolInvocationReceipt {
  const inputHash = sha256Stable(input);
  const inputSchemaHash = plan.inputSchema == null ? null : sha256Stable(plan.inputSchema);
  const outputSchemaHash = plan.outputSchema == null ? null : sha256Stable(plan.outputSchema);
  const receiptSeed = {
    toolId: plan.toolId,
    network: plan.network,
    agentAddress: plan.agentAddress.toLowerCase(),
    endpoint: plan.endpoint,
    method: plan.method,
    inputHash,
    inputSchemaHash,
    outputSchemaHash,
  };
  const receiptId = `erc8257-invoke-${sha256Stable(receiptSeed).slice(0, 16)}`;

  return {
    receiptId,
    toolId: plan.toolId,
    toolName: plan.name,
    network: plan.network,
    agentAddress: plan.agentAddress,
    method: plan.method,
    endpoint: plan.endpoint,
    ready: plan.ready,
    inputOk: report.ok,
    inputHash,
    inputSchemaHash,
    outputSchemaHash,
    requiresX402Receipt: plan.requiresX402Receipt,
    estimatedPriceUsdc: plan.estimatedPriceUsdc,
    idempotencyKey: receiptId,
    warnings: plan.warnings,
    issues: report.issues,
  };
}

export function formatToolInvocationReceipt(receipt: ToolInvocationReceipt): string {
  const lines = [
    `ERC-8257 invocation receipt ${receipt.receiptId}`,
    `tool: #${String(receipt.toolId)} ${receipt.toolName}`,
    `ready: ${String(receipt.ready)}`,
    `input_ok: ${String(receipt.inputOk)}`,
    `endpoint: ${receipt.endpoint ?? "(missing)"}`,
    `network: ${receipt.network}`,
    `agent: ${truncateAddress(receipt.agentAddress)}`,
    `input_hash: ${receipt.inputHash}`,
    `input_schema_hash: ${receipt.inputSchemaHash ?? "missing"}`,
    `output_schema_hash: ${receipt.outputSchemaHash ?? "missing"}`,
    `requires_x402_receipt: ${String(receipt.requiresX402Receipt)}`,
    `idempotency_key: ${receipt.idempotencyKey}`,
  ];

  if (receipt.warnings.length > 0) {
    lines.push("warnings:");
    for (const warning of receipt.warnings) lines.push(`  • ${warning}`);
  }

  if (receipt.issues.length > 0) {
    lines.push("issues:");
    for (const issue of receipt.issues) {
      lines.push(`  • ${issue.code} at ${issue.path}: ${issue.message}`);
    }
  }

  return lines.join("\n");
}

export function formatToolInvocationInputReport(report: ToolInvocationInputReport): string {
  const lines = [
    `ERC-8257 invocation input preflight for #${String(report.toolId)} ${report.toolName}`,
    `ok: ${String(report.ok)}`,
    `issues: ${String(report.issueCount)}`,
  ];

  for (const issue of report.issues) {
    lines.push(`  • ${issue.code} at ${issue.path}: ${issue.message}`);
  }

  return lines.join("\n");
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

function selectInvocationCandidate(
  brief: ToolBrief,
  toolId: number | undefined,
): ToolBriefCandidate | undefined {
  if (toolId == null) return brief.candidates[0];
  return brief.candidates.find((candidate) => candidate.tool.toolId === toolId);
}

function truncateAddress(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function tokenize(input: string): string[] {
  return unique(
    input
      .toLowerCase()
      .split(/[^a-z0-9]+/u)
      .map((term) => term.trim())
      .filter((term) => term.length >= 3),
  );
}

function normalizeList(values: readonly string[]): string[] {
  return unique(values.map((value) => value.toLowerCase().trim()).filter(Boolean));
}

function hasSchema(schema: Record<string, unknown> | null | undefined): boolean {
  return schema != null && Object.keys(schema).length > 0;
}

function inputReport(
  plan: ToolInvocationPlan,
  issues: readonly ToolInvocationInputIssue[],
): ToolInvocationInputReport {
  return {
    ok: issues.length === 0,
    toolId: plan.toolId,
    toolName: plan.name,
    issueCount: issues.length,
    issues,
  };
}

function validateValueAgainstSchema(
  schema: Record<string, unknown>,
  value: unknown,
  path: string,
  issues: ToolInvocationInputIssue[],
): void {
  const schemaType = schema.type;
  if (typeof schemaType !== "string") return;

  if (!matchesJsonSchemaType(value, schemaType)) {
    issues.push({
      code: "field_type_mismatch",
      path,
      message: `Expected ${schemaType} but received ${jsonValueType(value)}`,
    });
    return;
  }

  if (schemaType !== "object") {
    if (schemaType === "array" && isPlainRecord(schema.items)) {
      for (const [index, item] of (value as unknown[]).entries()) {
        validateValueAgainstSchema(schema.items, item, `${path}[${String(index)}]`, issues);
      }
    }
    if (!["string", "number", "integer", "boolean", "array", "null"].includes(schemaType)) {
      issues.push({ code: "unsupported_schema_type", path, message: `Unsupported schema type ${schemaType}` });
    }
    return;
  }

  if (!isPlainRecord(value)) {
    issues.push({ code: "input_not_object", path, message: "Expected an object input" });
    return;
  }

  const required = Array.isArray(schema.required)
    ? schema.required.filter((field): field is string => typeof field === "string")
    : [];
  for (const field of required) {
    if (!(field in value)) {
      issues.push({
        code: "required_field_missing",
        path: `${path}.${field}`,
        message: `Missing required field ${field}`,
      });
    }
  }

  const properties = isPlainRecord(schema.properties) ? schema.properties : {};
  for (const [field, propertySchema] of Object.entries(properties)) {
    if (!(field in value) || !isPlainRecord(propertySchema)) continue;
    validateValueAgainstSchema(propertySchema, value[field], `${path}.${field}`, issues);
  }
}

function matchesJsonSchemaType(value: unknown, schemaType: string): boolean {
  switch (schemaType) {
    case "object":
      return isPlainRecord(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "null":
      return value === null;
    default:
      return true;
  }
}

function sha256Stable(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === undefined) return "undefined";
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`).join(",")}}`;
}

function jsonValueType(value: unknown): string {
  if (Array.isArray(value)) return "array";
  if (value === null) return "null";
  return typeof value;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unique(values: readonly string[]): string[] {
  return Array.from(new Set(values));
}

function getX402PriceUsdc(manifest: ToolManifest | null | undefined): number | null {
  const pricing = manifest?.pricing;
  if (pricing == null || Array.isArray(pricing) || pricing.x402 == null) return null;
  const parsed = Number.parseFloat(pricing.x402.usdc);
  return Number.isFinite(parsed) ? parsed : null;
}
