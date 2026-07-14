import type { SoulMetadata } from "../src/types.js";

export type ActionFormat = "code" | "json" | "text";

export type ActionFormatIssueCode =
  | "no_declared_action_format"
  | "unsupported_action_format"
  | "format_mismatch"
  | "malformed_json";

export interface ActionFormatIssue {
  readonly code: ActionFormatIssueCode;
  readonly detail: string;
}

export interface ActionFormatOptions {
  /** Explicit expected format. Defaults to `action_format` parsed from soul frontmatter. */
  readonly expectedFormat?: ActionFormat;
  /** Minimum score required to pass. Defaults to 1. */
  readonly minScore?: number;
}

export interface ActionFormatReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly expected_format?: ActionFormat;
  readonly declared_format?: ActionFormat;
  readonly detected_format: ActionFormat;
  readonly detected_formats: readonly ActionFormat[];
  readonly issues: readonly ActionFormatIssue[];
}

const DEFAULT_MIN_SCORE = 1;
const SUPPORTED_FORMATS = new Set<ActionFormat>(["code", "json", "text"]);
const CODE_FENCE_PATTERN = /```(?:python|py|javascript|js|typescript|ts|bash|sh|solidity|sol|sql|ruby|go|rust|rs)?\s*[\r\n][\s\S]*?```/iu;
const CODE_SHAPE_PATTERN = /(?:^|\n)\s*(?:const|let|var|async\s+function|function|class|def|import|from|return|if\s*\(|for\s*\(|while\s*\(|[A-Za-z_][\w.]*\s*=|[A-Za-z_][\w.]*\([^\n]*\))\b/u;

export function scoreActionFormat(
  soul: Pick<SoulMetadata, "content">,
  output: string,
  options: ActionFormatOptions = {}
): ActionFormatReport {
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  const declared = extractDeclaredActionFormat(soul);
  const expected = options.expectedFormat ?? declared;
  const detection = detectActionFormat(output);
  const issues: ActionFormatIssue[] = [...detection.issues];

  if (declared === undefined && options.expectedFormat === undefined) {
    issues.push({
      code: "no_declared_action_format",
      detail: "No action_format frontmatter field was declared and no expectedFormat option was supplied."
    });
  }

  if (expected !== undefined && !detection.detectedFormats.includes(expected)) {
    issues.push({
      code: "format_mismatch",
      detail: `Expected ${expected} action output, detected ${detection.primaryFormat}.`
    });
  }

  const score = expected === undefined ? 0 : detection.detectedFormats.includes(expected) && detection.issues.length === 0 ? 1 : 0;

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    ...(expected !== undefined ? { expected_format: expected } : {}),
    ...(declared !== undefined ? { declared_format: declared } : {}),
    detected_format: detection.primaryFormat,
    detected_formats: detection.detectedFormats,
    issues
  };
}

export function extractDeclaredActionFormat(soul: Pick<SoulMetadata, "content">): ActionFormat | undefined {
  const frontmatter = extractFrontmatter(soul.content);
  const line = frontmatter.find((candidate) => /^action_format\s*:/iu.test(candidate.trim()));
  if (line === undefined) return undefined;
  const raw = line.split(":").slice(1).join(":").trim().replace(/^['"]|['"]$/gu, "").toLowerCase();
  if (SUPPORTED_FORMATS.has(raw as ActionFormat)) return raw as ActionFormat;
  return undefined;
}

function detectActionFormat(output: string): {
  readonly primaryFormat: ActionFormat;
  readonly detectedFormats: readonly ActionFormat[];
  readonly issues: readonly ActionFormatIssue[];
} {
  const trimmed = output.trim();
  const issues: ActionFormatIssue[] = [];
  const formats: ActionFormat[] = [];

  if (looksLikeJson(trimmed)) {
    if (!canParseJsonPayload(trimmed)) {
      issues.push({ code: "malformed_json", detail: "Output looks like JSON but could not be parsed." });
    } else {
      formats.push("json");
    }
  }

  if (CODE_FENCE_PATTERN.test(trimmed) || CODE_SHAPE_PATTERN.test(trimmed)) {
    formats.push("code");
  }

  if (formats.length === 0) formats.push("text");
  const uniqueFormats = [...new Set(formats)];
  return {
    primaryFormat: uniqueFormats[0] ?? "text",
    detectedFormats: uniqueFormats,
    issues
  };
}

function looksLikeJson(value: string): boolean {
  return (value.startsWith("{") && value.endsWith("}")) || (value.startsWith("[") && value.endsWith("]"));
}

function canParseJsonPayload(value: string): boolean {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

function extractFrontmatter(content: string): readonly string[] {
  const lines = content.split(/\r?\n/u);
  if (lines[0]?.trim() !== "---") return [];
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  return end > 0 ? lines.slice(1, end) : [];
}
