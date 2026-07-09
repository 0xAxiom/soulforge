export type ProceduralMemorySection = "problem" | "steps" | "pitfalls" | "verification";

export interface ProceduralMemoryDocument {
  readonly id: string;
  readonly title: string;
  readonly source_uri?: string;
  readonly tags: readonly string[];
  readonly problem: string;
  readonly steps: readonly string[];
  readonly pitfalls: readonly string[];
  readonly verification: readonly string[];
  readonly summary: string;
}

export interface ProceduralMemoryIssue {
  readonly code:
    | "missing_title"
    | "missing_problem"
    | "missing_steps"
    | "missing_verification"
    | "empty_section";
  readonly section?: ProceduralMemorySection;
  readonly message: string;
}

export interface ProceduralMemoryParseOptions {
  readonly id?: string;
  readonly sourceUri?: string;
  readonly tags?: readonly string[];
}

export interface ProceduralMemoryParseReport {
  readonly ok: boolean;
  readonly document?: ProceduralMemoryDocument;
  readonly issues: readonly ProceduralMemoryIssue[];
}

const SECTION_ALIASES: Readonly<Record<string, ProceduralMemorySection>> = {
  problem: "problem",
  purpose: "problem",
  context: "problem",
  steps: "steps",
  procedure: "steps",
  workflow: "steps",
  pitfalls: "pitfalls",
  gotchas: "pitfalls",
  verification: "verification",
  verify: "verification",
  tests: "verification"
};

export function parseProceduralMemoryDocument(
  markdown: string,
  options: ProceduralMemoryParseOptions = {}
): ProceduralMemoryParseReport {
  const title = extractTitle(markdown);
  const sections = extractSections(markdown);
  const problem = normalizeBlock(sections.problem ?? "");
  const steps = extractListItems(sections.steps ?? "");
  const pitfalls = extractListItems(sections.pitfalls ?? "");
  const verification = extractListItems(sections.verification ?? "");
  const issues: ProceduralMemoryIssue[] = [];

  if (title.length === 0) {
    issues.push({ code: "missing_title", message: "Procedural memory documents need a stable top-level title." });
  }
  if (problem.length === 0) {
    issues.push({ code: "missing_problem", section: "problem", message: "Missing non-empty problem/context section." });
  }
  if (steps.length === 0) {
    issues.push({ code: "missing_steps", section: "steps", message: "Missing numbered or bullet procedure steps." });
  }
  if (verification.length === 0) {
    issues.push({ code: "missing_verification", section: "verification", message: "Missing runnable verification steps." });
  }

  for (const section of ["problem", "steps", "pitfalls", "verification"] as const) {
    const raw = sections[section];
    if (raw !== undefined && normalizeBlock(raw).length === 0) {
      issues.push({ code: "empty_section", section, message: `Section ${section} exists but is empty.` });
    }
  }

  if (issues.some((issue) => issue.code !== "empty_section")) {
    return { ok: false, issues };
  }

  const document: ProceduralMemoryDocument = {
    id: options.id ?? slugify(title),
    title,
    ...(options.sourceUri !== undefined ? { source_uri: options.sourceUri } : {}),
    tags: options.tags ?? [],
    problem,
    steps,
    pitfalls,
    verification,
    summary: buildSummary(title, problem, steps, verification)
  };

  return { ok: true, document, issues };
}

export function renderProceduralMemoryPrompt(document: ProceduralMemoryDocument): string {
  const lines = [
    `<procedural_memory id="${escapeAttribute(document.id)}">`,
    `Title: ${document.title}`,
    `Problem: ${document.problem}`,
    "Steps:",
    ...document.steps.map((step, index) => `${String(index + 1)}. ${step}`),
    "Pitfalls:",
    ...(document.pitfalls.length === 0 ? ["- None declared."] : document.pitfalls.map((pitfall) => `- ${pitfall}`)),
    "Verification:",
    ...document.verification.map((item) => `- ${item}`),
    "</procedural_memory>"
  ];
  return lines.join("\n");
}

function extractTitle(markdown: string): string {
  const titleMatch = /^#\s+(.+)$/m.exec(markdown);
  return normalizeBlock(titleMatch?.[1] ?? "").replace(/^[-–—\s]+/, "");
}

function extractSections(markdown: string): Partial<Record<ProceduralMemorySection, string>> {
  const lines = markdown.split(/\r?\n/);
  const sections: Partial<Record<ProceduralMemorySection, string[]>> = {};
  let current: ProceduralMemorySection | undefined;

  for (const line of lines) {
    const heading = /^(#{2,6})\s+(.+?)\s*$/.exec(line);
    if (heading !== null) {
      current = normalizeHeading(heading[2] ?? "");
      if (current !== undefined && sections[current] === undefined) {
        sections[current] = [];
      }
      continue;
    }
    if (current !== undefined) {
      sections[current]?.push(line);
    }
  }

  const result: Partial<Record<ProceduralMemorySection, string>> = {};
  for (const section of ["problem", "steps", "pitfalls", "verification"] as const) {
    const linesForSection = sections[section];
    if (linesForSection !== undefined) {
      result[section] = linesForSection.join("\n");
    }
  }
  return result;
}

function normalizeHeading(heading: string): ProceduralMemorySection | undefined {
  const normalized = heading.toLowerCase().replace(/[^a-z0-9\s-]/g, "").trim();
  const direct = SECTION_ALIASES[normalized];
  if (direct !== undefined) {
    return direct;
  }
  const firstWord = normalized.split(/[\s-]+/)[0];
  return firstWord === undefined ? undefined : SECTION_ALIASES[firstWord];
}

function extractListItems(block: string): readonly string[] {
  const items = block
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^(?:[-*+]\s+|\d+[.)]\s+)/, "").trim())
    .filter(Boolean);
  return [...new Set(items)];
}

function normalizeBlock(value: string): string {
  return value.replace(/<!--.*?-->/gs, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(" ").trim();
}

function slugify(value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug.length === 0 ? "procedural-memory" : slug;
}

function buildSummary(title: string, problem: string, steps: readonly string[], verification: readonly string[]): string {
  const firstStep = stripTerminalPeriod(steps[0] ?? "no steps");
  const firstVerification = stripTerminalPeriod(verification[0] ?? "no verification");
  return `${title}: ${problem} First step: ${firstStep}. Verify with: ${firstVerification}.`;
}

function stripTerminalPeriod(value: string): string {
  return value.replace(/\.$/, "");
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
