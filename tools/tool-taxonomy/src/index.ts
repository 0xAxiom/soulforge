/**
 * tools/tool-taxonomy — deterministic domain bucketing for agent tool libraries.
 *
 * Implements the domain-bucketed tool taxonomy lesson from
 * research/2026-05-27-coinbase-agentkit.md without importing AgentKit or creating
 * a framework adapter. It turns mixed tool manifests into stable buckets an agent
 * can expose, prune, or audit before placing tools in model context.
 */

export type ToolDomain = "finance" | "social" | "data" | "infrastructure" | "memory" | "safety" | "unknown";
export type SideEffectClass = "read" | "write" | "economic" | "publish" | "admin" | "unknown";

export interface TaxonomyToolDescriptor {
  readonly name: string;
  readonly description?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly networks?: readonly string[] | undefined;
  readonly pricing?: {
    readonly currency?: string | undefined;
    readonly amount?: number | string | undefined;
  } | null | undefined;
  readonly inputSchema?: Record<string, unknown> | null | undefined;
  readonly outputSchema?: Record<string, unknown> | null | undefined;
  readonly sideEffects?: readonly SideEffectClass[] | undefined;
}

export interface ToolTaxonomyOptions {
  readonly preferredDomains?: readonly ToolDomain[] | undefined;
  readonly requireNetworkForEconomic?: boolean | undefined;
  readonly requireSchemas?: boolean | undefined;
}

export interface ToolTaxonomyIssue {
  readonly tool: string;
  readonly code:
    | "missing_description"
    | "missing_network_scope"
    | "missing_input_schema"
    | "missing_output_schema"
    | "ambiguous_domain"
    | "unknown_side_effect";
  readonly severity: "warning" | "error";
  readonly message: string;
}

export interface ClassifiedTool<T extends TaxonomyToolDescriptor = TaxonomyToolDescriptor> {
  readonly tool: T;
  readonly domain: ToolDomain;
  readonly side_effect_class: SideEffectClass;
  readonly matched_terms: readonly string[];
  readonly context_label: string;
  readonly issues: readonly ToolTaxonomyIssue[];
}

export interface ToolTaxonomyBucket<T extends TaxonomyToolDescriptor = TaxonomyToolDescriptor> {
  readonly domain: ToolDomain;
  readonly tools: readonly ClassifiedTool<T>[];
  readonly count: number;
  readonly economic_count: number;
  readonly write_count: number;
}

export interface ToolTaxonomyReport<T extends TaxonomyToolDescriptor = TaxonomyToolDescriptor> {
  readonly total_tools: number;
  readonly buckets: readonly ToolTaxonomyBucket<T>[];
  readonly classified: readonly ClassifiedTool<T>[];
  readonly issues: readonly ToolTaxonomyIssue[];
  readonly ready_for_context: boolean;
}

const DOMAIN_TERMS: Record<Exclude<ToolDomain, "unknown">, readonly string[]> = {
  finance: ["bankr", "swap", "trade", "token", "wallet", "portfolio", "price", "payment", "x402", "usdc", "defi"],
  social: ["tweet", "twitter", "x ", "post", "reply", "mention", "farcaster", "cast", "social", "message"],
  data: ["search", "retrieve", "crawl", "fetch", "query", "index", "document", "knowledge", "read", "inspect"],
  infrastructure: ["deploy", "registry", "mcp", "endpoint", "webhook", "rpc", "node", "status", "health", "route"],
  memory: ["memory", "recall", "reflect", "session", "state", "checkpoint", "snapshot", "resume"],
  safety: ["guard", "filter", "approval", "policy", "redact", "moderation", "refusal", "limit", "cap"]
};

const SIDE_EFFECT_TERMS: Record<Exclude<SideEffectClass, "unknown">, readonly string[]> = {
  read: ["read", "get", "fetch", "search", "scan", "inspect", "profile", "query", "list"],
  write: ["write", "save", "store", "update", "create", "checkpoint", "remember", "dispatch"],
  economic: ["pay", "payment", "x402", "swap", "trade", "send", "transfer", "buy", "sell", "mint", "stake", "usdc"],
  publish: ["tweet", "post", "reply", "publish", "send message", "cast", "webhook"],
  admin: ["deploy", "register", "admin", "configure", "delete", "rotate", "revoke"]
};

const DOMAIN_ORDER: readonly ToolDomain[] = ["finance", "social", "data", "infrastructure", "memory", "safety", "unknown"];

export function classifyTool<T extends TaxonomyToolDescriptor>(
  tool: T,
  options: ToolTaxonomyOptions = {}
): ClassifiedTool<T> {
  const text = descriptorText(tool);
  const domainMatches = scoreDomains(text, options.preferredDomains ?? []);
  const best = domainMatches[0];
  const second = domainMatches[1];
  const domain = best !== undefined && best.score > 0 ? best.domain : "unknown";
  const sideEffectClass = chooseSideEffect(tool, text);
  const issues = buildIssues(tool, domain, sideEffectClass, best, second, options);
  return {
    tool,
    domain,
    side_effect_class: sideEffectClass,
    matched_terms: best?.matchedTerms ?? [],
    context_label: `${domain}:${sideEffectClass}:${tool.name}`,
    issues
  };
}

export function buildToolTaxonomy<T extends TaxonomyToolDescriptor>(
  tools: readonly T[],
  options: ToolTaxonomyOptions = {}
): ToolTaxonomyReport<T> {
  const classified = tools.map((tool) => classifyTool(tool, options));
  const buckets = DOMAIN_ORDER.map((domain) => {
    const bucketTools = classified.filter((entry) => entry.domain === domain);
    return {
      domain,
      tools: bucketTools,
      count: bucketTools.length,
      economic_count: bucketTools.filter((entry) => entry.side_effect_class === "economic").length,
      write_count: bucketTools.filter((entry) => entry.side_effect_class === "write" || entry.side_effect_class === "publish" || entry.side_effect_class === "admin").length
    } satisfies ToolTaxonomyBucket<T>;
  }).filter((bucket) => bucket.count > 0);
  const issues = classified.flatMap((entry) => entry.issues);
  return {
    total_tools: tools.length,
    buckets,
    classified,
    issues,
    ready_for_context: issues.every((issue) => issue.severity !== "error")
  };
}

export function formatToolTaxonomy(report: ToolTaxonomyReport, title = "tool taxonomy"): string {
  const lines = [`${title}: ${String(report.total_tools)} tools, ready=${String(report.ready_for_context)}`];
  for (const bucket of report.buckets) {
    lines.push(`- ${bucket.domain} (${String(bucket.count)} tools, economic=${String(bucket.economic_count)}, writes=${String(bucket.write_count)})`);
    for (const entry of bucket.tools) {
      const issueCodes = entry.issues.length === 0 ? "ok" : entry.issues.map((issue) => issue.code).join(",");
      lines.push(`  • ${entry.tool.name} [${entry.side_effect_class}] ${issueCodes}`);
    }
  }
  return lines.join("\n");
}

function descriptorText(tool: TaxonomyToolDescriptor): string {
  return [tool.name, tool.description ?? "", ...(tool.tags ?? [])].join(" ").toLowerCase();
}

function scoreDomains(text: string, preferredDomains: readonly ToolDomain[]) {
  const scores = Object.entries(DOMAIN_TERMS).map(([domain, terms]) => {
    const matchedTerms = terms.filter((term) => text.includes(term));
    const preferenceBoost = preferredDomains.includes(domain as ToolDomain) ? 0.25 : 0;
    return { domain: domain as Exclude<ToolDomain, "unknown">, score: matchedTerms.length + preferenceBoost, matchedTerms };
  });
  return scores.sort((a, b) => b.score - a.score || DOMAIN_ORDER.indexOf(a.domain) - DOMAIN_ORDER.indexOf(b.domain));
}

function chooseSideEffect(tool: TaxonomyToolDescriptor, text: string): SideEffectClass {
  if (tool.sideEffects !== undefined && tool.sideEffects.length > 0) {
    return tool.sideEffects[0] ?? "unknown";
  }
  for (const klass of ["economic", "publish", "admin", "write", "read"] as const) {
    if (SIDE_EFFECT_TERMS[klass].some((term) => text.includes(term))) {
      return klass;
    }
  }
  return "unknown";
}

function buildIssues(
  tool: TaxonomyToolDescriptor,
  domain: ToolDomain,
  sideEffectClass: SideEffectClass,
  best: { readonly score: number; readonly domain: ToolDomain } | undefined,
  second: { readonly score: number; readonly domain: ToolDomain } | undefined,
  options: ToolTaxonomyOptions
): ToolTaxonomyIssue[] {
  const issues: ToolTaxonomyIssue[] = [];
  if ((tool.description ?? "").trim().length === 0) {
    issues.push({ tool: tool.name, code: "missing_description", severity: "warning", message: "Tool has no description for model context." });
  }
  if (sideEffectClass === "unknown") {
    issues.push({ tool: tool.name, code: "unknown_side_effect", severity: "warning", message: "Tool side-effect class could not be inferred." });
  }
  if (domain === "unknown" || (best !== undefined && second !== undefined && best.score > 0 && best.score === second.score)) {
    issues.push({ tool: tool.name, code: "ambiguous_domain", severity: "warning", message: "Tool domain is ambiguous; add tags or a clearer description." });
  }
  if (options.requireNetworkForEconomic !== false && sideEffectClass === "economic" && (tool.networks ?? []).length === 0) {
    issues.push({ tool: tool.name, code: "missing_network_scope", severity: "error", message: "Economic tools must declare supported networks before agent exposure." });
  }
  if (options.requireSchemas === true && tool.inputSchema == null) {
    issues.push({ tool: tool.name, code: "missing_input_schema", severity: "error", message: "Tool is missing an input schema." });
  }
  if (options.requireSchemas === true && tool.outputSchema == null) {
    issues.push({ tool: tool.name, code: "missing_output_schema", severity: "error", message: "Tool is missing an output schema." });
  }
  return issues;
}
