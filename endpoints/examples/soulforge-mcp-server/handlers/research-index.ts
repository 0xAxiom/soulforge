import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export interface ResearchNoteIndexEntry {
  slug: string;
  title: string;
  date: string | null;
  path: string;
  resource_uri: string;
  summary: string;
  learnings: string[];
}

export interface ResearchNoteDoc {
  slug: string;
  title: string;
  date: string | null;
  path: string;
  resource_uri: string;
  summary: string;
  learnings: string[];
  markdown: string;
}

const repoRoot = resolve(new URL("../../../..", import.meta.url).pathname);
const researchDir = join(repoRoot, "research");

function assertSafeSlug(slug: string): void {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9-]+$/.test(slug)) {
    throw new Error("Research note slug must be date-prefixed kebab-case.");
  }
}

function firstHeading(markdown: string, fallback: string): string {
  return markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? fallback;
}

function dateFromSlug(slug: string): string | null {
  return slug.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
}

function firstParagraph(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  let afterHeading = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith("#")) {
      afterHeading = true;
      continue;
    }
    if (!afterHeading || line.length === 0 || line === "---" || line.startsWith("|")) {
      continue;
    }
    return line.replace(/`/g, "");
  }
  return "No summary paragraph found.";
}

function extractSection(markdown: string, headingPattern: RegExp): string {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => headingPattern.test(line.trim()));
  if (start < 0) {
    return "";
  }
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s+/.test(line.trim())) {
      break;
    }
    body.push(line);
  }
  return body.join("\n").trim();
}

function extractLearnings(markdown: string): string[] {
  const section = extractSection(markdown, /^##\s+What\s+soulforge\s+can\s+learn\b/i);
  if (section.length === 0) {
    return [];
  }

  const learnings: string[] = [];
  for (const raw of section.split(/\r?\n/)) {
    const line = raw.trim();
    const bullet =
      line.match(/^(?:[-*]|\d+\.)\s+(.+)$/)?.[1]?.trim()
      ?? line.match(/^\*\*(\d+\.\s+.+?)\*\*/)?.[1]?.trim();
    if (bullet != null && bullet.length > 0) {
      learnings.push(bullet.replace(/\*\*/g, ""));
    }
  }
  return learnings;
}

function noteFromMarkdown(slug: string, markdown: string): ResearchNoteIndexEntry {
  return {
    slug,
    title: firstHeading(markdown, slug),
    date: dateFromSlug(slug),
    path: `research/${slug}.md`,
    resource_uri: `soulforge://research/notes/${slug}`,
    summary: firstParagraph(markdown),
    learnings: extractLearnings(markdown),
  };
}

export function researchNoteIndex(): ResearchNoteIndexEntry[] {
  if (!existsSync(researchDir)) {
    return [];
  }

  return readdirSync(researchDir)
    .filter((entry) => entry.endsWith(".md"))
    .filter((entry) => statSync(join(researchDir, entry)).isFile())
    .map((entry) => {
      const slug = basename(entry, ".md");
      const markdown = readFileSync(join(researchDir, entry), "utf8");
      return noteFromMarkdown(slug, markdown);
    })
    .sort((a, b) => b.slug.localeCompare(a.slug));
}

export function researchNoteDoc(slug: string): ResearchNoteDoc {
  assertSafeSlug(slug);
  const notePath = join(researchDir, `${slug}.md`);
  const markdown = readFileSync(notePath, "utf8");
  return {
    ...noteFromMarkdown(slug, markdown),
    markdown,
  };
}
