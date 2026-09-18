import type { RecallResult } from "./recall.js";

export type RecallContextIssueCode =
  | "invalid_max_chars"
  | "invalid_min_score"
  | "duplicate_memory"
  | "below_min_score"
  | "memory_over_budget"
  | "budget_exhausted";

export interface RecallContextIssue {
  readonly code: RecallContextIssueCode;
  readonly message: string;
  readonly memory_id?: string | undefined;
}

export interface RecallContextOptions {
  /** Maximum rendered memory characters. Default 4000. */
  readonly maxChars?: number | undefined;
  /** Exclude memories with a composite recall score below this value. Default 0. */
  readonly minScore?: number | undefined;
  /** Optional heading used when rendering the prompt block. */
  readonly heading?: string | undefined;
}

export interface RecallContextMemory {
  readonly id: string;
  readonly namespace: string;
  readonly text: string;
  readonly score: number;
  readonly importance: number;
  readonly provenance_created_at: string;
  readonly char_count: number;
}

export interface RecallContextReceipt {
  readonly schema_version: "recall-context.v1";
  readonly ok: boolean;
  readonly max_chars: number;
  readonly min_score: number;
  readonly heading: string;
  readonly included_memories: readonly RecallContextMemory[];
  readonly skipped_memories: readonly { readonly id: string; readonly reason: RecallContextIssueCode; readonly char_count: number }[];
  readonly rendered_char_count: number;
  readonly issues: readonly RecallContextIssue[];
}

const DEFAULT_MAX_CHARS = 4000;
const DEFAULT_HEADING = "Relevant recalled memory";

export function buildRecallContext(
  results: readonly RecallResult[],
  options: RecallContextOptions = {}
): RecallContextReceipt {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const minScore = options.minScore ?? 0;
  const heading = normalizeHeading(options.heading ?? DEFAULT_HEADING);
  const issues: RecallContextIssue[] = [];
  const skipped: RecallContextReceipt["skipped_memories"] extends readonly (infer T)[] ? T[] : never = [];

  if (!Number.isInteger(maxChars) || maxChars <= 0) {
    return emptyReceipt(maxChars, minScore, heading, [{ code: "invalid_max_chars", message: "maxChars must be a positive integer." }]);
  }
  if (!Number.isFinite(minScore) || minScore < 0 || minScore > 1) {
    return emptyReceipt(maxChars, minScore, heading, [{ code: "invalid_min_score", message: "minScore must be between 0 and 1." }]);
  }

  const seen = new Set<string>();
  let remaining = maxChars;
  const included: RecallContextMemory[] = [];

  const ordered = [...results].sort((a, b) => b.score - a.score || b.importance - a.importance || a.namespace.localeCompare(b.namespace) || a.id.localeCompare(b.id));
  for (const result of ordered) {
    const stableId = `${result.namespace}:${result.id}`;
    const text = normalizeText(result.text);
    const charCount = text.length;

    if (seen.has(stableId)) {
      issues.push({ code: "duplicate_memory", message: "Duplicate recall result skipped.", memory_id: stableId });
      skipped.push({ id: stableId, reason: "duplicate_memory", char_count: charCount });
      continue;
    }
    seen.add(stableId);

    if (result.score < minScore) {
      issues.push({ code: "below_min_score", message: "Recall result score is below minScore.", memory_id: stableId });
      skipped.push({ id: stableId, reason: "below_min_score", char_count: charCount });
      continue;
    }
    if (charCount > maxChars) {
      issues.push({ code: "memory_over_budget", message: "Single recalled memory exceeds the full context budget.", memory_id: stableId });
      skipped.push({ id: stableId, reason: "memory_over_budget", char_count: charCount });
      continue;
    }
    if (charCount > remaining) {
      issues.push({ code: "budget_exhausted", message: "Recalled memory skipped because context budget was exhausted.", memory_id: stableId });
      skipped.push({ id: stableId, reason: "budget_exhausted", char_count: charCount });
      continue;
    }

    included.push({
      id: result.id,
      namespace: result.namespace,
      text,
      score: roundScore(result.score),
      importance: roundScore(result.importance),
      provenance_created_at: result.provenance.generated_at,
      char_count: charCount
    });
    remaining -= charCount;
  }

  return {
    schema_version: "recall-context.v1",
    ok: included.length > 0,
    max_chars: maxChars,
    min_score: minScore,
    heading,
    included_memories: included,
    skipped_memories: skipped,
    rendered_char_count: included.reduce((sum, memory) => sum + memory.char_count, 0),
    issues
  };
}

export function renderRecallContext(receipt: RecallContextReceipt): string {
  if (receipt.included_memories.length === 0) return "";
  const sections = receipt.included_memories.map((memory) =>
    [
      `### ${memory.namespace}:${memory.id}`,
      `score=${memory.score.toFixed(4)} importance=${memory.importance.toFixed(4)} created_at=${memory.provenance_created_at}`,
      memory.text
    ].join("\n")
  );
  return [`## ${receipt.heading}`, ...sections].join("\n\n");
}

function normalizeText(text: string): string {
  return text.trim().replace(/\s+\n/g, "\n");
}

function normalizeHeading(heading: string): string {
  const trimmed = heading.trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_HEADING;
}

function roundScore(value: number): number {
  return Number(value.toFixed(4));
}

function emptyReceipt(
  maxChars: number,
  minScore: number,
  heading: string,
  issues: readonly RecallContextIssue[]
): RecallContextReceipt {
  return {
    schema_version: "recall-context.v1",
    ok: false,
    max_chars: maxChars,
    min_score: minScore,
    heading,
    included_memories: [],
    skipped_memories: [],
    rendered_char_count: 0,
    issues
  };
}
