/**
 * tools/capability-matrix — network-aware capability matrix for agent tool sets.
 *
 * Implements the capability-scoping lesson from research/2026-05-27-coinbase-agentkit.md
 * without importing AgentKit: tools declare supported networks and side-effect classes,
 * and the planner receives a deterministic readiness matrix before tools enter context.
 */

export type CapabilitySideEffect = "read" | "write" | "economic" | "publish" | "admin" | "unknown";

export interface CapabilityDescriptor {
  readonly name: string;
  readonly description?: string | undefined;
  readonly networks?: readonly string[] | undefined;
  readonly sideEffects?: readonly CapabilitySideEffect[] | undefined;
  readonly requiresWallet?: boolean | undefined;
  readonly inputSchema?: Record<string, unknown> | null | undefined;
  readonly outputSchema?: Record<string, unknown> | null | undefined;
  readonly pricing?: {
    readonly currency?: string | undefined;
    readonly amount?: number | string | undefined;
  } | null | undefined;
  readonly paymentPolicy?: {
    readonly service?: string | undefined;
    readonly asset?: string | undefined;
    readonly maxPayment?: number | string | undefined;
    readonly requiredApprovalTool?: string | undefined;
    readonly approvedByTool?: string | undefined;
  } | null | undefined;
}

export interface CapabilityMatrixOptions {
  readonly targetNetwork?: string | undefined;
  readonly requireSchemas?: boolean | undefined;
  readonly requireNetworkScope?: boolean | undefined;
  readonly registeredServices?: readonly string[] | undefined;
  readonly maxPayment?: number | string | undefined;
  readonly requireUsdcForPayments?: boolean | undefined;
}

export interface CapabilityMatrixIssue {
  readonly tool: string;
  readonly code:
    | "missing_network_scope"
    | "unsupported_target_network"
    | "missing_input_schema"
    | "missing_output_schema"
    | "economic_without_wallet_boundary"
    | "payment_unregistered_service"
    | "payment_non_usdc_asset"
    | "payment_exceeds_cap"
    | "payment_missing_approval_evidence";
  readonly severity: "warning" | "error";
  readonly message: string;
}

export interface CapabilityNetworkRow {
  readonly network: string;
  readonly tool_names: readonly string[];
  readonly read_count: number;
  readonly write_count: number;
  readonly economic_count: number;
}

export interface CapabilityMatrixEntry<T extends CapabilityDescriptor = CapabilityDescriptor> {
  readonly tool: T;
  readonly network_scope: readonly string[];
  readonly side_effects: readonly CapabilitySideEffect[];
  readonly supported_on_target: boolean;
  readonly context_label: string;
  readonly issues: readonly CapabilityMatrixIssue[];
}

export interface CapabilityMatrixReport<T extends CapabilityDescriptor = CapabilityDescriptor> {
  readonly total_tools: number;
  readonly target_network: string | null;
  readonly rows: readonly CapabilityNetworkRow[];
  readonly entries: readonly CapabilityMatrixEntry<T>[];
  readonly issues: readonly CapabilityMatrixIssue[];
  readonly ready_for_dispatch: boolean;
}

export function buildCapabilityMatrix<T extends CapabilityDescriptor>(
  tools: readonly T[],
  options: CapabilityMatrixOptions = {}
): CapabilityMatrixReport<T> {
  const target = normalizeNetwork(options.targetNetwork);
  const entries = tools.map((tool) => buildEntry(tool, target, options));
  const rows = buildRows(entries);
  const issues = entries.flatMap((entry) => entry.issues);
  return {
    total_tools: tools.length,
    target_network: target,
    rows,
    entries,
    issues,
    ready_for_dispatch: issues.every((issue) => issue.severity !== "error")
  };
}

export function formatCapabilityMatrix(report: CapabilityMatrixReport, title = "capability matrix"): string {
  const lines = [
    `${title}: ${String(report.total_tools)} tools, target=${report.target_network ?? "none"}, ready=${String(report.ready_for_dispatch)}`
  ];
  for (const row of report.rows) {
    lines.push(`- ${row.network}: ${String(row.tool_names.length)} tools (read=${String(row.read_count)}, write=${String(row.write_count)}, economic=${String(row.economic_count)})`);
    lines.push(`  ${row.tool_names.join(", ")}`);
  }
  const blocking = report.issues.filter((issue) => issue.severity === "error");
  if (blocking.length > 0) {
    lines.push("blocking issues:");
    for (const issue of blocking) {
      lines.push(`- ${issue.tool}: ${issue.code}`);
    }
  }
  return lines.join("\n");
}

function buildEntry<T extends CapabilityDescriptor>(
  tool: T,
  target: string | null,
  options: CapabilityMatrixOptions
): CapabilityMatrixEntry<T> {
  const networkScope = normalizeNetworks(tool.networks);
  const sideEffects = normalizeSideEffects(tool.sideEffects);
  const supportedOnTarget = target === null || networkScope.includes("*") || networkScope.includes(target);
  const issues = buildIssues(tool, networkScope, sideEffects, supportedOnTarget, target, options);
  return {
    tool,
    network_scope: networkScope,
    side_effects: sideEffects,
    supported_on_target: supportedOnTarget,
    context_label: `${networkScope.join("+")}:${sideEffects.join("+")}:${tool.name}`,
    issues
  };
}

function buildRows(entries: readonly CapabilityMatrixEntry[]): CapabilityNetworkRow[] {
  const map = new Map<string, CapabilityMatrixEntry[]>();
  for (const entry of entries) {
    for (const network of entry.network_scope) {
      const current = map.get(network) ?? [];
      current.push(entry);
      map.set(network, current);
    }
  }

  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([network, networkEntries]) => ({
      network,
      tool_names: networkEntries.map((entry) => entry.tool.name).sort(),
      read_count: networkEntries.filter((entry) => entry.side_effects.includes("read")).length,
      write_count: networkEntries.filter((entry) => entry.side_effects.some((effect) => effect === "write" || effect === "publish" || effect === "admin")).length,
      economic_count: networkEntries.filter((entry) => entry.side_effects.includes("economic")).length
    }));
}

function buildIssues(
  tool: CapabilityDescriptor,
  networkScope: readonly string[],
  sideEffects: readonly CapabilitySideEffect[],
  supportedOnTarget: boolean,
  target: string | null,
  options: CapabilityMatrixOptions
): CapabilityMatrixIssue[] {
  const issues: CapabilityMatrixIssue[] = [];
  const requireNetwork = options.requireNetworkScope ?? true;
  if (requireNetwork && networkScope.includes("*")) {
    issues.push({
      tool: tool.name,
      code: "missing_network_scope",
      severity: sideEffects.includes("economic") ? "error" : "warning",
      message: "Tool should declare explicit networks before model dispatch."
    });
  }
  if (target !== null && !supportedOnTarget) {
    issues.push({
      tool: tool.name,
      code: "unsupported_target_network",
      severity: "error",
      message: `Tool does not support target network ${target}.`
    });
  }
  if (options.requireSchemas === true && tool.inputSchema == null) {
    issues.push({ tool: tool.name, code: "missing_input_schema", severity: "error", message: "Tool is missing an input schema." });
  }
  if (options.requireSchemas === true && tool.outputSchema == null) {
    issues.push({ tool: tool.name, code: "missing_output_schema", severity: "error", message: "Tool is missing an output schema." });
  }
  if (sideEffects.includes("economic") && tool.requiresWallet !== true) {
    issues.push({
      tool: tool.name,
      code: "economic_without_wallet_boundary",
      severity: "error",
      message: "Economic tools must declare an explicit wallet/signing boundary."
    });
  }
  if (sideEffects.includes("economic") || tool.paymentPolicy != null) {
    issues.push(...buildPaymentPolicyIssues(tool, options));
  }
  return issues;
}

function buildPaymentPolicyIssues(tool: CapabilityDescriptor, options: CapabilityMatrixOptions): CapabilityMatrixIssue[] {
  const issues: CapabilityMatrixIssue[] = [];
  const policy = tool.paymentPolicy;
  const registeredServices = new Set((options.registeredServices ?? []).map(normalizeServiceName));
  const requireUsdc = options.requireUsdcForPayments ?? true;

  if (policy?.service !== undefined && registeredServices.size > 0 && !registeredServices.has(normalizeServiceName(policy.service))) {
    issues.push({
      tool: tool.name,
      code: "payment_unregistered_service",
      severity: "error",
      message: `Payment service ${policy.service} is not in the registered service allowlist.`
    });
  }

  const asset = policy?.asset ?? tool.pricing?.currency;
  if (requireUsdc && asset !== undefined && normalizeAsset(asset) !== "usdc") {
    issues.push({
      tool: tool.name,
      code: "payment_non_usdc_asset",
      severity: "error",
      message: "Paid request tools must use USDC unless the caller explicitly disables the USDC requirement."
    });
  }

  const cap = parseAmount(options.maxPayment);
  const declaredMax = parseAmount(policy?.maxPayment ?? tool.pricing?.amount);
  if (cap !== null && declaredMax !== null && declaredMax > cap) {
    issues.push({
      tool: tool.name,
      code: "payment_exceeds_cap",
      severity: "error",
      message: `Payment maximum ${String(declaredMax)} exceeds cap ${String(cap)}.`
    });
  }

  if (policy?.requiredApprovalTool !== undefined && policy.approvedByTool !== policy.requiredApprovalTool) {
    issues.push({
      tool: tool.name,
      code: "payment_missing_approval_evidence",
      severity: "error",
      message: `Paid request requires approval evidence from ${policy.requiredApprovalTool}.`
    });
  }

  return issues;
}

function normalizeNetworks(networks: readonly string[] | undefined): readonly string[] {
  const normalized = (networks ?? [])
    .map(normalizeNetwork)
    .filter((network): network is string => network !== null);
  return normalized.length === 0 ? ["*"] : [...new Set(normalized)].sort();
}

function normalizeNetwork(network: string | undefined): string | null {
  const normalized = network?.trim().toLowerCase();
  if (normalized === undefined || normalized.length === 0) return null;
  if (normalized === "base mainnet") return "base";
  if (normalized === "base sepolia") return "base-sepolia";
  return normalized;
}

function normalizeServiceName(service: string | undefined): string {
  return service?.trim().toLowerCase() ?? "";
}

function normalizeAsset(asset: string): string {
  return asset.trim().toLowerCase();
}

function parseAmount(amount: number | string | undefined): number | null {
  if (typeof amount === "number" && Number.isFinite(amount)) return amount;
  if (typeof amount !== "string") return null;
  const normalized = amount.trim().replace(/^\$/, "");
  if (normalized.length === 0) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeSideEffects(sideEffects: readonly CapabilitySideEffect[] | undefined): readonly CapabilitySideEffect[] {
  if (sideEffects === undefined || sideEffects.length === 0) return ["unknown"];
  return [...new Set(sideEffects)].sort();
}
