/**
 * Synchronous rule checks for ExecutionFilter.beforeToolCall.
 * Each check is pure: no side effects, no I/O. The filter runner owns state and emission.
 */

import type { JsonObject, JsonValue } from "../../../observability/src/types.js";

// ─── Spending cap ─────────────────────────────────────────────────────────────

export interface SpendingCapResult {
  readonly allowed: boolean;
  readonly capRemainingUsd: number;
}

export function checkSpendingCap(
  estimatedCostUsd: number,
  totalCostUsdSoFar: number,
  capUsd: number
): SpendingCapResult {
  const remaining = Math.max(0, capUsd - totalCostUsdSoFar);
  return {
    allowed: totalCostUsdSoFar + estimatedCostUsd <= capUsd,
    capRemainingUsd: remaining,
  };
}

// ─── Domain allowlist ─────────────────────────────────────────────────────────

export interface DomainAllowlistResult {
  readonly allowed: boolean;
  readonly domain?: string | undefined;
}

export function checkDomainAllowlist(
  url: string,
  allowlist: readonly string[]
): DomainAllowlistResult {
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return { allowed: false };
  }

  const allowed = allowlist.some((allowed) => {
    // exact match or subdomain match (allowed = "example.com" allows "api.example.com")
    return hostname === allowed || hostname.endsWith(`.${allowed}`);
  });

  return { allowed, domain: hostname };
}

// ─── PII pattern detection ────────────────────────────────────────────────────

export interface PiiResult {
  readonly detected: boolean;
  readonly patternsFound: string[];
}

export function checkPiiPatterns(payload: JsonObject, patterns: readonly string[]): PiiResult {
  const flat = flattenJsonValues(payload);
  const patternsFound: string[] = [];

  for (const pattern of patterns) {
    const re = new RegExp(pattern, "i");
    if (flat.some((v) => re.test(v))) {
      patternsFound.push(pattern);
    }
  }

  return { detected: patternsFound.length > 0, patternsFound };
}

function flattenJsonValues(obj: JsonObject): string[] {
  const results: string[] = [];
  for (const value of Object.values(obj)) {
    collectStrings(value, results);
  }
  return results;
}

function collectStrings(value: JsonValue, out: string[]): void {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value !== null && typeof value === "object") {
    for (const v of Object.values(value)) collectStrings(v, out);
  }
}

// ─── Rate limit ───────────────────────────────────────────────────────────────

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly callCount: number;
  readonly maxCalls: number;
}

export function checkRateLimit(callCount: number, maxCalls: number): RateLimitResult {
  return {
    allowed: callCount < maxCalls,
    callCount,
    maxCalls,
  };
}

// ─── Default PII patterns (common patterns for convenience) ──────────────────

export const DEFAULT_PII_PATTERNS: readonly string[] = [
  // email
  "[a-zA-Z0-9._%+\\-]+@[a-zA-Z0-9.\\-]+\\.[a-zA-Z]{2,}",
  // US phone
  "\\b(?:\\+?1[\\s.-]?)?\\(?[2-9]\\d{2}\\)?[\\s.-]?\\d{3}[\\s.-]?\\d{4}\\b",
  // SSN
  "\\b\\d{3}-\\d{2}-\\d{4}\\b",
  // credit card (16-digit)
  "\\b\\d{4}[\\s-]?\\d{4}[\\s-]?\\d{4}[\\s-]?\\d{4}\\b",
];
