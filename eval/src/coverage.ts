/**
 * eval/src/coverage.ts — State key coverage signal for eval golden tests.
 *
 * Implements the "Eval coverage signal" described in docs/ARCHITECTURE.md
 * (§ "Typed State Schema"):
 *
 *   "A golden test can assert that every declared state key was written at
 *    least once during a successful run. Keys that are declared but never
 *    written indicate dead code or a missing tool call."
 *
 * This module scans a soul's `state_schema` frontmatter declaration and
 * checks whether each declared key is referenced in at least one golden's
 * expected output. A key that never appears in any golden is flagged as
 * potentially dead code or a gap in golden coverage.
 *
 * No model calls. No external I/O. Deterministic; safe for unit tests and
 * CI validation.
 *
 * Usage:
 *   import { computeGoldenCoverage } from "./coverage.js";
 *   const report = computeGoldenCoverage(soul, goldens);
 *   if (!report.full_coverage) {
 *     console.warn("Uncovered required keys:", report.uncovered_required);
 *   }
 */

import type { GoldenCase, SoulMetadata } from "./types.js";

// ─── Types ────────────────────────────────────────────────────────────────────

/** A single field parsed from state_schema frontmatter. */
export interface StateSchemaField {
  /** Key name as declared (without trailing "?"). */
  readonly key: string;
  /** Type string (e.g. "string", "string[]", "{ passed: boolean }"). */
  readonly type: string;
  /** True if the field was declared with a trailing "?" in the key name. */
  readonly optional: boolean;
}

/** Parsed state_schema: ordered list of typed fields. */
export interface StateSchemaDeclaration {
  readonly fields: readonly StateSchemaField[];
}

/** Coverage stats for a single state key. */
export interface KeyCoverage {
  readonly key: string;
  readonly type: string;
  readonly optional: boolean;
  /** True if this key appears in at least one golden. */
  readonly covered: boolean;
  /** Number of goldens that mention this key. */
  readonly golden_count: number;
  /** IDs of goldens that mention this key. */
  readonly golden_ids: readonly string[];
}

/** Full coverage report for a soul's state_schema across its goldens. */
export interface GoldenCoverageReport {
  readonly soul_name: string;
  readonly soul_version: string;
  /** Total keys declared in state_schema. */
  readonly schema_key_count: number;
  /** Keys that appear in at least one golden. */
  readonly covered_count: number;
  /** Required keys that appear in no golden. */
  readonly uncovered_required_count: number;
  /** Optional keys that appear in no golden. */
  readonly uncovered_optional_count: number;
  /**
   * Coverage percentage: covered / required keys × 100.
   * Optional keys that are uncovered do not reduce coverage.
   * Returns 100 when there are no required keys.
   */
  readonly coverage_pct: number;
  /** True iff all required (non-optional) keys are covered by at least one golden. */
  readonly full_coverage: boolean;
  /** Per-key breakdown. */
  readonly keys: readonly KeyCoverage[];
  /** Required key names that appear in no golden. */
  readonly uncovered_required: readonly string[];
  /** Optional key names that appear in no golden. */
  readonly uncovered_optional: readonly string[];
}

// ─── State schema parser ──────────────────────────────────────────────────────

/**
 * Parse state_schema from raw soul markdown content.
 * Returns null if the soul has no state_schema frontmatter block.
 *
 * Handles the YAML-in-frontmatter pattern used by soulforge souls:
 *   state_schema:
 *     research_findings: string[]
 *     draft: string
 *     fact_check_report?: "{ passed: boolean, issues: string[] }"
 *
 * Keys with a trailing "?" are optional. Type values may be quoted strings.
 */
export function parseStateSchema(content: string): StateSchemaDeclaration | null {
  const lines = content.split(/\r?\n/);
  if (lines[0] !== "---") return null;
  const fmEnd = lines.findIndex((line, i) => i > 0 && line === "---");
  if (fmEnd === -1) return null;

  const fields: StateSchemaField[] = [];
  let inStateSchema = false;

  for (let i = 1; i < fmEnd; i++) {
    const line = lines[i];
    if (line === undefined) continue;

    // Detect state_schema: block start (no value on same line)
    if (/^state_schema:\s*$/.test(line)) {
      inStateSchema = true;
      continue;
    }

    // Stop if we hit a new top-level key (not indented)
    if (inStateSchema && /^[a-zA-Z_]/.test(line)) {
      inStateSchema = false;
    }

    // Parse nested key-value under state_schema (2-space indent required)
    if (inStateSchema && /^\s{2}[a-zA-Z_]/.test(line)) {
      // Match: "  key?: type" or "  key: type" or "  key?: 'type'" or "  key: \"type\""
      const match = /^\s{2,}([a-zA-Z_][a-zA-Z0-9_]*)(\?)?\s*:\s*(.+)$/.exec(line);
      if (!match) continue;
      const rawKey = match[1] ?? "";
      const optional = match[2] === "?";
      const rawType = (match[3] ?? "").trim().replace(/^["']|["']$/g, "");
      fields.push({ key: rawKey, type: rawType, optional });
    }
  }

  if (fields.length === 0) return null;
  return { fields };
}

// ─── Coverage check ───────────────────────────────────────────────────────────

/**
 * Determine whether a key name appears in a golden's expected output or criteria.
 *
 * Searches:
 *   - expected_behavior.replay_output
 *   - expected_behavior.summary
 *   - all criterion.must_include arrays
 *
 * A match is a word-boundary occurrence of the key name (case-sensitive).
 * This avoids false positives from partial matches (e.g. "draft" inside "drafted").
 */
function keyAppearsInGolden(key: string, golden: GoldenCase): boolean {
  const pattern = new RegExp(`\\b${escapeRegExp(key)}\\b`);

  if (pattern.test(golden.expected_behavior.replay_output)) return true;
  if (pattern.test(golden.expected_behavior.summary)) return true;

  for (const criterion of golden.criteria) {
    if (criterion.must_include) {
      for (const phrase of criterion.must_include) {
        if (pattern.test(phrase)) return true;
      }
    }
    if (criterion.semantic_keywords) {
      for (const kw of criterion.semantic_keywords) {
        if (pattern.test(kw)) return true;
      }
    }
  }

  return false;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ─── Entry point ──────────────────────────────────────────────────────────────

/**
 * Compute golden coverage for a soul's declared state_schema.
 *
 * For each key in `state_schema`, checks whether it appears in at least one
 * golden's expected output. Returns a full coverage report.
 *
 * Returns null if the soul has no state_schema declaration — coverage is
 * not meaningful for souls without typed state.
 */
export function computeGoldenCoverage(
  soul: SoulMetadata,
  goldens: readonly GoldenCase[]
): GoldenCoverageReport | null {
  const schema = parseStateSchema(soul.content);
  if (schema === null) return null;

  const keys: KeyCoverage[] = schema.fields.map((field) => {
    const matchingIds = goldens
      .filter((g) => keyAppearsInGolden(field.key, g))
      .map((g) => g.id);

    return {
      key: field.key,
      type: field.type,
      optional: field.optional,
      covered: matchingIds.length > 0,
      golden_count: matchingIds.length,
      golden_ids: matchingIds
    };
  });

  const coveredCount = keys.filter((k) => k.covered).length;
  const uncoveredRequired = keys.filter((k) => !k.covered && !k.optional).map((k) => k.key);
  const uncoveredOptional = keys.filter((k) => !k.covered && k.optional).map((k) => k.key);

  const requiredCount = keys.filter((k) => !k.optional).length;
  const coveredRequiredCount = keys.filter((k) => !k.optional && k.covered).length;
  const coveragePct =
    requiredCount === 0 ? 100 : Math.round((coveredRequiredCount / requiredCount) * 100);

  return {
    soul_name: soul.name,
    soul_version: soul.soul_version,
    schema_key_count: keys.length,
    covered_count: coveredCount,
    uncovered_required_count: uncoveredRequired.length,
    uncovered_optional_count: uncoveredOptional.length,
    coverage_pct: coveragePct,
    full_coverage: uncoveredRequired.length === 0,
    keys,
    uncovered_required: uncoveredRequired,
    uncovered_optional: uncoveredOptional
  };
}
