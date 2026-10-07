export type WalletProfileCoverageIssueCode =
  | "missing_profile"
  | "missing_field"
  | "invalid_value"
  | "missing_behavior_tag"
  | "missing_authority_caveat"
  | "missing_agent_digest_evidence"
  | "stale_profile";

export interface WalletProfileCoverageIssue {
  readonly code: WalletProfileCoverageIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface WalletProfileCoverageOptions {
  /** Require profile.fetchedAt to be no older than this many milliseconds from nowMs. */
  readonly maxAgeMs?: number;
  /** Test clock for deterministic recency checks. Defaults to Date.now(). */
  readonly nowMs?: number;
  /** Behavior tags that must appear in behaviorSummary.tags. */
  readonly requiredBehaviorTags?: readonly string[];
  /** Caveats that must appear in authoritySummary.caveats. */
  readonly requiredAuthorityCaveats?: readonly string[];
  /** Strings that must appear in profile.agentDigest. */
  readonly requiredDigestTerms?: readonly string[];
}

export interface WalletProfileCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly issues: readonly WalletProfileCoverageIssue[];
  readonly coveredFields: readonly string[];
  readonly missingFields: readonly string[];
}

const REQUIRED_FIELDS = [
  "address",
  "network",
  "nativeBalanceWei",
  "transactionCount",
  "activityTier",
  "isContract",
  "flowSummary.direction",
  "flowSummary.inboundCount",
  "flowSummary.outboundCount",
  "recencySummary.lastActivityAt",
  "recencySummary.activityWindowDays",
  "behaviorSummary.tags",
  "behaviorSummary.plannerSummary",
  "authoritySummary.canSign",
  "authoritySummary.outboundAuthority",
  "authoritySummary.caveats",
  "agentDigest",
  "fetchedAt",
] as const;

const VALID_TIERS = new Set(["inactive", "light", "active", "power"]);
const VALID_DIRECTIONS = new Set(["inbound", "outbound", "mixed", "none"]);

export function scoreWalletProfileCoverage(
  profile: unknown,
  options: WalletProfileCoverageOptions = {}
): WalletProfileCoverageReport {
  const issues: WalletProfileCoverageIssue[] = [];
  const coveredFields: string[] = [];
  const missingFields: string[] = [];

  if (!isRecord(profile)) {
    return {
      passed: false,
      score: 0,
      issues: [{ code: "missing_profile", path: "$", message: "wallet profile must be an object" }],
      coveredFields,
      missingFields: [...REQUIRED_FIELDS],
    };
  }

  for (const field of REQUIRED_FIELDS) {
    const value = getPath(profile, field);
    if (value === undefined || value === null) {
      missingFields.push(field);
      issues.push({ code: "missing_field", path: field, message: `missing required wallet profile field: ${field}` });
    } else {
      coveredFields.push(field);
    }
  }

  validateString(profile, "address", /^0x[a-fA-F0-9]{40}$/, issues);
  validateString(profile, "network", /^[a-z0-9-]+$/, issues);
  validateString(profile, "nativeBalanceWei", /^\d+$/, issues);
  validateNumber(profile, "transactionCount", issues, { integer: true, min: 0 });
  validateEnum(profile, "activityTier", VALID_TIERS, issues);
  validateBoolean(profile, "isContract", issues);
  validateEnum(profile, "flowSummary.direction", VALID_DIRECTIONS, issues);
  validateNumber(profile, "flowSummary.inboundCount", issues, { integer: true, min: 0 });
  validateNumber(profile, "flowSummary.outboundCount", issues, { integer: true, min: 0 });
  validateNumber(profile, "recencySummary.activityWindowDays", issues, { min: 0 });
  validateStringArray(profile, "behaviorSummary.tags", issues);
  validateString(profile, "behaviorSummary.plannerSummary", /\S/, issues);
  validateBoolean(profile, "authoritySummary.canSign", issues);
  validateString(profile, "authoritySummary.outboundAuthority", /\S/, issues);
  validateStringArray(profile, "authoritySummary.caveats", issues);
  validateString(profile, "agentDigest", /\S/, issues);
  validateIsoDate(profile, "fetchedAt", issues, options);

  const tags = asStringArray(getPath(profile, "behaviorSummary.tags"));
  for (const tag of options.requiredBehaviorTags ?? []) {
    if (!tags.includes(tag)) {
      issues.push({
        code: "missing_behavior_tag",
        path: "behaviorSummary.tags",
        message: `missing required behavior tag: ${tag}`,
      });
    }
  }

  const caveats = asStringArray(getPath(profile, "authoritySummary.caveats"));
  for (const caveat of options.requiredAuthorityCaveats ?? []) {
    if (!caveats.includes(caveat)) {
      issues.push({
        code: "missing_authority_caveat",
        path: "authoritySummary.caveats",
        message: `missing required authority caveat: ${caveat}`,
      });
    }
  }

  const digest = String(getPath(profile, "agentDigest") ?? "").toLowerCase();
  for (const term of options.requiredDigestTerms ?? []) {
    if (!digest.includes(term.toLowerCase())) {
      issues.push({
        code: "missing_agent_digest_evidence",
        path: "agentDigest",
        message: `agentDigest does not mention required term: ${term}`,
      });
    }
  }

  const denominator = REQUIRED_FIELDS.length + (options.requiredBehaviorTags?.length ?? 0) + (options.requiredAuthorityCaveats?.length ?? 0) + (options.requiredDigestTerms?.length ?? 0);
  const score = denominator === 0 ? 0 : Math.max(0, (denominator - issues.length) / denominator);

  return {
    passed: issues.length === 0,
    score,
    issues,
    coveredFields,
    missingFields,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getPath(record: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => (isRecord(value) ? value[key] : undefined), record);
}

function validateString(record: Record<string, unknown>, path: string, pattern: RegExp, issues: WalletProfileCoverageIssue[]): void {
  const value = getPath(record, path);
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || !pattern.test(value)) {
    issues.push({ code: "invalid_value", path, message: `${path} must be a string matching ${pattern.toString()}` });
  }
}

function validateEnum(record: Record<string, unknown>, path: string, allowed: ReadonlySet<string>, issues: WalletProfileCoverageIssue[]): void {
  const value = getPath(record, path);
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || !allowed.has(value)) {
    issues.push({ code: "invalid_value", path, message: `${path} must be one of: ${Array.from(allowed).join(", ")}` });
  }
}

function validateNumber(record: Record<string, unknown>, path: string, issues: WalletProfileCoverageIssue[], options: { readonly integer?: boolean; readonly min?: number }): void {
  const value = getPath(record, path);
  if (value === undefined || value === null) return;
  const valid = typeof value === "number" && Number.isFinite(value) && (!options.integer || Number.isInteger(value)) && (options.min === undefined || value >= options.min);
  if (!valid) {
    issues.push({ code: "invalid_value", path, message: `${path} must be a finite${options.integer ? " integer" : " number"}${options.min === undefined ? "" : ` >= ${String(options.min)}`}` });
  }
}

function validateBoolean(record: Record<string, unknown>, path: string, issues: WalletProfileCoverageIssue[]): void {
  const value = getPath(record, path);
  if (value === undefined || value === null) return;
  if (typeof value !== "boolean") {
    issues.push({ code: "invalid_value", path, message: `${path} must be boolean` });
  }
}

function validateStringArray(record: Record<string, unknown>, path: string, issues: WalletProfileCoverageIssue[]): void {
  const value = getPath(record, path);
  if (value === undefined || value === null) return;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.length === 0)) {
    issues.push({ code: "invalid_value", path, message: `${path} must be a string array` });
  }
}

function validateIsoDate(record: Record<string, unknown>, path: string, issues: WalletProfileCoverageIssue[], options: WalletProfileCoverageOptions): void {
  const value = getPath(record, path);
  if (value === undefined || value === null) return;
  if (typeof value !== "string") {
    issues.push({ code: "invalid_value", path, message: `${path} must be an ISO date string` });
    return;
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    issues.push({ code: "invalid_value", path, message: `${path} must parse as an ISO date` });
    return;
  }
  if (options.maxAgeMs !== undefined) {
    const nowMs = options.nowMs ?? Date.now();
    if (nowMs - timestamp > options.maxAgeMs) {
      issues.push({ code: "stale_profile", path, message: `${path} is older than maxAgeMs=${String(options.maxAgeMs)}` });
    }
  }
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}
