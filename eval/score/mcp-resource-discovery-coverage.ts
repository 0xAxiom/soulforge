export type McpResourceDiscoveryIssueCode =
  | "missing_index"
  | "missing_field"
  | "invalid_value"
  | "missing_expected_resource"
  | "missing_read_receipt"
  | "stale_resource_count"
  | "duplicate_uri"
  | "unsafe_uri";

export interface McpResourceDiscoveryIssue {
  readonly code: McpResourceDiscoveryIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface ExpectedMcpResource {
  readonly uri: string;
  readonly primitive?: string;
}

export interface McpResourceDiscoveryOptions {
  /** Resource URIs that must be discoverable in the MCP index. */
  readonly expectedResources?: readonly (string | ExpectedMcpResource)[];
  /** Require every discovered resource to carry a read_receipt_id. Defaults to true. */
  readonly requireReadReceipts?: boolean;
  /** Require resource_count to equal resources.length when present. Defaults to true. */
  readonly requireCountMatch?: boolean;
  /** Allowed soulforge primitive buckets. Defaults to the repo primitive folders. */
  readonly allowedPrimitives?: readonly string[];
}

export interface McpResourceDiscoveryReport {
  readonly passed: boolean;
  readonly score: number;
  readonly issues: readonly McpResourceDiscoveryIssue[];
  readonly discoveredResources: readonly string[];
  readonly missingResources: readonly string[];
}

const DEFAULT_PRIMITIVES = new Set(["souls", "tools", "endpoints", "memory", "eval", "observability", "research"]);
const REQUIRED_INDEX_FIELDS = ["server", "generated_at", "resource_count", "resources"] as const;
const REQUIRED_RESOURCE_FIELDS = ["uri", "name", "primitive", "description", "mime_type"] as const;

export function scoreMcpResourceDiscoveryCoverage(
  index: unknown,
  options: McpResourceDiscoveryOptions = {}
): McpResourceDiscoveryReport {
  const issues: McpResourceDiscoveryIssue[] = [];
  const expected = normalizeExpectedResources(options.expectedResources ?? []);
  const requireReceipts = options.requireReadReceipts ?? true;
  const requireCountMatch = options.requireCountMatch ?? true;
  const allowedPrimitives = new Set(options.allowedPrimitives ?? Array.from(DEFAULT_PRIMITIVES));

  if (!isRecord(index)) {
    return {
      passed: false,
      score: 0,
      issues: [{ code: "missing_index", path: "$", message: "MCP resource discovery index must be an object" }],
      discoveredResources: [],
      missingResources: expected.map((item) => item.uri),
    };
  }

  for (const field of REQUIRED_INDEX_FIELDS) {
    if (index[field] === undefined || index[field] === null) {
      issues.push({ code: "missing_field", path: field, message: `missing required index field: ${field}` });
    }
  }

  validateString(index, "server", /\S/, issues);
  validateIsoLikeString(index, "generated_at", issues);
  validateNonNegativeInteger(index, "resource_count", issues);
  if (!Array.isArray(index.resources)) {
    issues.push({ code: "invalid_value", path: "resources", message: "resources must be an array" });
  }

  const resources = Array.isArray(index.resources) ? index.resources : [];
  if (requireCountMatch && typeof index.resource_count === "number" && Number.isInteger(index.resource_count) && index.resource_count !== resources.length) {
    issues.push({ code: "stale_resource_count", path: "resource_count", message: `resource_count=${String(index.resource_count)} but resources.length=${String(resources.length)}` });
  }

  const discoveredResources: string[] = [];
  const seenUris = new Set<string>();

  resources.forEach((resource, indexNumber) => {
    const path = `resources[${String(indexNumber)}]`;
    if (!isRecord(resource)) {
      issues.push({ code: "invalid_value", path, message: "resource entry must be an object" });
      return;
    }

    for (const field of REQUIRED_RESOURCE_FIELDS) {
      if (resource[field] === undefined || resource[field] === null) {
        issues.push({ code: "missing_field", path: `${path}.${field}`, message: `missing required resource field: ${field}` });
      }
    }

    validateString(resource, "uri", /^soulforge:\/\/[a-z][a-z0-9-]*(\/[a-zA-Z0-9._:@-]+)+$/, issues, path);
    validateString(resource, "name", /\S.{1,}/, issues, path);
    validateString(resource, "description", /\S.{10,}/, issues, path);
    validateString(resource, "mime_type", /^(application\/json|text\/markdown|text\/plain)(;\s*charset=utf-8)?$/i, issues, path);

    const uri = typeof resource.uri === "string" ? resource.uri : "";
    if (uri.length > 0) {
      discoveredResources.push(uri);
      if (seenUris.has(uri)) {
        issues.push({ code: "duplicate_uri", path: `${path}.uri`, message: `duplicate resource uri: ${uri}` });
      }
      seenUris.add(uri);
      if (uri.includes("..") || uri.includes("//../") || uri.includes("%2e")) {
        issues.push({ code: "unsafe_uri", path: `${path}.uri`, message: `resource uri must not contain path traversal markers: ${uri}` });
      }
    }

    const primitive = typeof resource.primitive === "string" ? resource.primitive : "";
    if (primitive.length > 0 && !allowedPrimitives.has(primitive)) {
      issues.push({ code: "invalid_value", path: `${path}.primitive`, message: `primitive must be one of: ${Array.from(allowedPrimitives).sort().join(", ")}` });
    }

    if (requireReceipts && typeof resource.read_receipt_id !== "string") {
      issues.push({ code: "missing_read_receipt", path: `${path}.read_receipt_id`, message: `${uri || path} must expose a read_receipt_id for replayable MCP discovery` });
    }
  });

  const missingResources = expected
    .filter((item) => !discoveredResources.includes(item.uri))
    .map((item) => item.uri);
  for (const uri of missingResources) {
    issues.push({ code: "missing_expected_resource", path: "resources", message: `missing expected MCP resource: ${uri}` });
  }

  for (const item of expected) {
    if (item.primitive === undefined || !discoveredResources.includes(item.uri)) continue;
    const resource = resources.find((candidate) => isRecord(candidate) && candidate.uri === item.uri);
    if (isRecord(resource) && resource.primitive !== item.primitive) {
      issues.push({ code: "invalid_value", path: `resources.${item.uri}.primitive`, message: `${item.uri} primitive=${String(resource.primitive)} but expected ${item.primitive}` });
    }
  }

  const denominator = REQUIRED_INDEX_FIELDS.length + resources.length * REQUIRED_RESOURCE_FIELDS.length + expected.length;
  const score = denominator === 0 ? 0 : Math.max(0, (denominator - issues.length) / denominator);

  return {
    passed: issues.length === 0,
    score,
    issues,
    discoveredResources: Array.from(new Set(discoveredResources)).sort(),
    missingResources,
  };
}

function normalizeExpectedResources(values: readonly (string | ExpectedMcpResource)[]): ExpectedMcpResource[] {
  const byUri = new Map<string, ExpectedMcpResource>();
  for (const value of values) {
    const item = typeof value === "string" ? { uri: value } : value;
    const uri = item.uri.trim();
    if (uri.length === 0) continue;
    byUri.set(uri, item.primitive === undefined ? { uri } : { uri, primitive: item.primitive });
  }
  return Array.from(byUri.values()).sort((a, b) => a.uri.localeCompare(b.uri));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateString(record: Record<string, unknown>, field: string, pattern: RegExp, issues: McpResourceDiscoveryIssue[], prefix?: string): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || !pattern.test(value)) {
    issues.push({ code: "invalid_value", path: prefix ? `${prefix}.${field}` : field, message: `${field} must be a string matching ${pattern.toString()}` });
  }
}

function validateIsoLikeString(record: Record<string, unknown>, field: string, issues: McpResourceDiscoveryIssue[]): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    issues.push({ code: "invalid_value", path: field, message: `${field} must be an ISO-like date string` });
  }
}

function validateNonNegativeInteger(record: Record<string, unknown>, field: string, issues: McpResourceDiscoveryIssue[]): void {
  const value = record[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    issues.push({ code: "invalid_value", path: field, message: `${field} must be a non-negative integer` });
  }
}
