/**
 * memory/src/memory-blocks.ts — labeled in-context memory block contracts.
 *
 * Souls can declare prompt-injected memory blocks in frontmatter. This module
 * parses that declaration, validates a runtime snapshot before injection, and
 * renders deterministic prompt blocks without mutating storage.
 */

export type MemoryBlockTier = "core" | "recall" | "archival" | "session";

export interface MemoryBlockDeclaration {
  readonly label: string;
  readonly description: string;
  readonly char_limit: number;
  readonly tier: MemoryBlockTier;
  readonly required: boolean;
}

export interface MemoryBlockContract {
  readonly blocks: readonly MemoryBlockDeclaration[];
}

export type MemoryBlockSnapshot = Record<string, string | null | undefined>;

export type MemoryBlockIssueCode =
  | "missing_memory_blocks"
  | "invalid_label"
  | "duplicate_label"
  | "missing_description"
  | "invalid_char_limit"
  | "invalid_tier"
  | "missing_required_block"
  | "block_over_limit"
  | "unknown_block";

export interface MemoryBlockIssue {
  readonly code: MemoryBlockIssueCode;
  readonly label?: string;
  readonly message: string;
}

export interface MemoryBlockParseReport {
  readonly ok: boolean;
  readonly contract: MemoryBlockContract | null;
  readonly issue_count: number;
  readonly issues: readonly MemoryBlockIssue[];
}

export interface MemoryBlockValidationOptions {
  /** Default true, because harnesses may carry non-prompt state beside prompt blocks. */
  readonly allowUnknownBlocks?: boolean;
}

export interface MemoryBlockValidationReport {
  readonly ok: boolean;
  readonly checked_block_count: number;
  readonly issue_count: number;
  readonly issues: readonly MemoryBlockIssue[];
}

export interface RenderMemoryBlockOptions extends MemoryBlockValidationOptions {
  /** Include optional blocks with empty values. Default false. */
  readonly includeEmptyOptional?: boolean;
}

const VALID_TIERS = new Set<MemoryBlockTier>(["core", "recall", "archival", "session"]);
const LABEL_PATTERN = /^[a-z][a-z0-9_-]*$/;

interface MutableBlockDraft {
  label?: string;
  description?: string;
  char_limit?: number;
  tier?: MemoryBlockTier;
  required?: boolean;
}

/** Parse a `memory_blocks:` frontmatter section from soul markdown. */
export function parseSoulMemoryBlocks(content: string): MemoryBlockParseReport {
  const frontmatter = extractFrontmatter(content);
  if (frontmatter === null) {
    return failure([{ code: "missing_memory_blocks", message: "Soul frontmatter is missing a memory_blocks declaration." }]);
  }

  const drafts = parseMemoryBlockDrafts(frontmatter);
  if (drafts.length === 0) {
    return failure([{ code: "missing_memory_blocks", message: "Soul frontmatter is missing a memory_blocks declaration." }]);
  }

  const issues: MemoryBlockIssue[] = [];
  const seenLabels = new Set<string>();
  const blocks: MemoryBlockDeclaration[] = [];

  for (const draft of drafts) {
    const label = draft.label?.trim() ?? "";
    if (!LABEL_PATTERN.test(label)) {
      const issue: MemoryBlockIssue = label.length > 0
        ? { code: "invalid_label", label, message: "Memory block labels must be kebab-case or snake_case and start with a lowercase letter." }
        : { code: "invalid_label", message: "Memory block labels must be kebab-case or snake_case and start with a lowercase letter." };
      issues.push(issue);
      continue;
    }
    if (seenLabels.has(label)) {
      issues.push({ code: "duplicate_label", label, message: `Memory block '${label}' is declared more than once.` });
      continue;
    }
    seenLabels.add(label);

    const description = draft.description?.trim() ?? "";
    if (description.length === 0) {
      issues.push({ code: "missing_description", label, message: `Memory block '${label}' must declare a description.` });
    }

    const charLimit = draft.char_limit;
    if (charLimit === undefined || !Number.isInteger(charLimit) || charLimit <= 0) {
      issues.push({ code: "invalid_char_limit", label, message: `Memory block '${label}' must declare a positive integer char_limit.` });
    }

    const tier = draft.tier ?? "core";
    if (!VALID_TIERS.has(tier)) {
      issues.push({ code: "invalid_tier", label, message: `Memory block '${label}' declares unsupported tier '${tier}'.` });
    }

    if (description.length > 0 && charLimit !== undefined && Number.isInteger(charLimit) && charLimit > 0 && VALID_TIERS.has(tier)) {
      blocks.push({
        label,
        description,
        char_limit: charLimit,
        tier,
        required: draft.required ?? false
      });
    }
  }

  return {
    ok: issues.length === 0,
    contract: blocks.length > 0 ? { blocks } : null,
    issue_count: issues.length,
    issues
  };
}

/** Validate a runtime block snapshot before prompt injection. */
export function validateMemoryBlockSnapshot(
  contract: MemoryBlockContract,
  snapshot: MemoryBlockSnapshot,
  options: MemoryBlockValidationOptions = {}
): MemoryBlockValidationReport {
  const { allowUnknownBlocks = true } = options;
  const issues: MemoryBlockIssue[] = [];
  const declared = new Set(contract.blocks.map((block) => block.label));

  for (const block of contract.blocks) {
    const value = snapshot[block.label];
    const text = value ?? "";
    if (block.required && text.trim().length === 0) {
      issues.push({ code: "missing_required_block", label: block.label, message: `Required memory block '${block.label}' is missing or empty.` });
      continue;
    }
    if (text.length > block.char_limit) {
      issues.push({ code: "block_over_limit", label: block.label, message: `Memory block '${block.label}' is ${String(text.length)} chars, over limit ${String(block.char_limit)}.` });
    }
  }

  if (!allowUnknownBlocks) {
    for (const label of Object.keys(snapshot)) {
      if (!declared.has(label)) {
        issues.push({ code: "unknown_block", label, message: `Memory block '${label}' is not declared by the soul.` });
      }
    }
  }

  return {
    ok: issues.length === 0,
    checked_block_count: contract.blocks.length,
    issue_count: issues.length,
    issues
  };
}

/** Parse a soul, validate a snapshot, and render deterministic prompt memory blocks. */
export function renderMemoryBlockPrompt(
  contract: MemoryBlockContract,
  snapshot: MemoryBlockSnapshot,
  options: RenderMemoryBlockOptions = {}
): string {
  const report = validateMemoryBlockSnapshot(contract, snapshot, options);
  if (!report.ok) {
    const codes = report.issues.map((issue) => issue.code).join(", ");
    throw new Error(`Cannot render invalid memory block snapshot: ${codes}`);
  }

  const includeEmptyOptional = options.includeEmptyOptional ?? false;
  const sections: string[] = [];
  for (const block of contract.blocks) {
    const value = snapshot[block.label] ?? "";
    if (!block.required && !includeEmptyOptional && value.trim().length === 0) continue;
    sections.push([
      `<memory_block label="${block.label}" tier="${block.tier}" char_limit="${String(block.char_limit)}">`,
      `description: ${block.description}`,
      value,
      `</memory_block>`
    ].join("\n"));
  }
  return sections.join("\n\n");
}

function extractFrontmatter(content: string): readonly string[] | null {
  const lines = content.split(/\r?\n/);
  if (lines[0] !== "---") return null;
  const end = lines.findIndex((line, index) => index > 0 && line === "---");
  if (end === -1) return null;
  return lines.slice(1, end);
}

function parseMemoryBlockDrafts(frontmatter: readonly string[]): MutableBlockDraft[] {
  const drafts: MutableBlockDraft[] = [];
  let inBlocks = false;
  let current: MutableBlockDraft | null = null;

  for (const line of frontmatter) {
    if (/^memory_blocks:\s*$/.test(line)) {
      inBlocks = true;
      continue;
    }
    if (inBlocks && /^[A-Za-z_][A-Za-z0-9_-]*\s*:/.test(line)) break;
    if (!inBlocks) continue;

    const listItem = /^\s{2,}-\s*(.*)$/.exec(line);
    if (listItem) {
      if (current !== null) drafts.push(current);
      current = {};
      const inline = listItem[1]?.trim() ?? "";
      if (inline.length > 0) applyField(current, inline);
      continue;
    }

    const field = /^\s{4,}([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    if (field && current !== null) {
      applyField(current, `${field[1] ?? ""}: ${field[2] ?? ""}`);
    }
  }

  if (current !== null) drafts.push(current);
  return drafts;
}

function applyField(draft: MutableBlockDraft, fieldLine: string): void {
  const match = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(fieldLine);
  if (!match) return;
  const key = match[1] ?? "";
  const value = unquote((match[2] ?? "").trim());
  switch (key) {
    case "label":
      draft.label = value;
      break;
    case "description":
      draft.description = value;
      break;
    case "char_limit": {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) draft.char_limit = parsed;
      break;
    }
    case "tier":
      if (VALID_TIERS.has(value as MemoryBlockTier)) draft.tier = value as MemoryBlockTier;
      else draft.tier = value as MemoryBlockTier;
      break;
    case "required":
      draft.required = value === "true";
      break;
    default:
      break;
  }
}

function unquote(value: string): string {
  return value.replace(/^['"]|['"]$/g, "");
}

function failure(issues: readonly MemoryBlockIssue[]): MemoryBlockParseReport {
  return { ok: false, contract: null, issue_count: issues.length, issues };
}
