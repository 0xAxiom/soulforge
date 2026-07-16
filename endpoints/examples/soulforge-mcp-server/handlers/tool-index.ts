import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export interface ToolIndexEntry {
  slug: string;
  title: string;
  description: string;
  has_readme: boolean;
  examples: string[];
  verification: string | null;
  resource_uri: string;
  readme_uri: string;
}

const repoRoot = resolve(new URL("../../../..", import.meta.url).pathname);
const toolsDir = join(repoRoot, "tools");

function firstHeading(markdown: string, fallback: string): string {
  const match = markdown.match(/^#\s+(.+)$/m);
  return match?.[1]?.trim() ?? fallback;
}

function firstParagraph(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  let inFence = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence || line.length === 0 || line.startsWith("#") || line.startsWith("|") || line === "---") {
      continue;
    }
    if (line.startsWith(">")) {
      continue;
    }
    return line.replace(/`/g, "");
  }
  return "No README description found.";
}

function extractExamples(markdown: string): string[] {
  const examples = new Set<string>();
  for (const match of markdown.matchAll(/`([^`\n]*(?:npm run|npx tsx|tsx|node )[^`\n]*)`/g)) {
    const command = match[1]?.trim();
    if (command != null && command.length > 0) {
      examples.add(command);
    }
  }
  for (const match of markdown.matchAll(/```(?:bash|sh|shell)?\n([\s\S]*?)```/g)) {
    const body = match[1] ?? "";
    for (const raw of body.split(/\r?\n/)) {
      const line = raw.trim().replace(/^\$\s*/, "");
      if (/^(npm run|npx tsx|tsx|node )\b/.test(line)) {
        examples.add(line);
      }
    }
  }
  return [...examples].sort();
}

function extractVerification(markdown: string): string | null {
  const verificationSection = markdown.match(/##\s+Verification\s*\n([\s\S]*?)(?:\n##\s+|$)/i)?.[1] ?? "";
  const command = extractExamples(verificationSection)[0];
  return command ?? null;
}

export function toolIndex(): ToolIndexEntry[] {
  return readdirSync(toolsDir)
    .filter((entry) => {
      const abs = join(toolsDir, entry);
      return statSync(abs).isDirectory() && existsSync(join(abs, "README.md"));
    })
    .map((slug) => {
      const readme = readFileSync(join(toolsDir, slug, "README.md"), "utf8");
      return {
        slug,
        title: firstHeading(readme, slug),
        description: firstParagraph(readme),
        has_readme: true,
        examples: extractExamples(readme),
        verification: extractVerification(readme),
        resource_uri: `soulforge://tools/${slug}`,
        readme_uri: `soulforge://tools/${slug}/README.md`,
      };
    })
    .sort((a, b) => a.slug.localeCompare(b.slug));
}

export function rawToolReadme(slug: string): string {
  if (!/^[a-z0-9-]+$/.test(slug)) {
    throw new Error("Tool slug must be kebab-case.");
  }
  const readmePath = join(toolsDir, slug, "README.md");
  return readFileSync(readmePath, "utf8");
}
