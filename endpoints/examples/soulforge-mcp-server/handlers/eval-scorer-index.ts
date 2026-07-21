import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export interface EvalScorerIndexEntry {
  slug: string;
  title: string;
  description: string;
  scorer_file: string;
  test_file: string | null;
  example_command: string | null;
  verification: string;
  resource_uri: string;
}

export interface EvalScorerDocBundle extends EvalScorerIndexEntry {
  readme_section: string;
}

const repoRoot = resolve(new URL("../../../..", import.meta.url).pathname);
const scoreDir = join(repoRoot, "eval", "score");
const examplesDir = join(repoRoot, "eval", "examples");
const scoreReadmePath = join(scoreDir, "README.md");
const hiddenSourceFiles = new Set(["index.ts", "judge.ts"]);

function assertSafeSlug(slug: string): void {
  if (!/^[a-z0-9-]+$/.test(slug)) {
    throw new Error("Eval scorer slug must be kebab-case.");
  }
}

function titleFromSlug(slug: string): string {
  return slug
    .split("-")
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function sourceFiles(): string[] {
  return readdirSync(scoreDir)
    .filter((entry) => {
      const abs = join(scoreDir, entry);
      return statSync(abs).isFile()
        && entry.endsWith(".ts")
        && !entry.endsWith(".test.ts")
        && !hiddenSourceFiles.has(entry);
    })
    .sort();
}

function parseReadmeTableDescriptions(markdown: string): Map<string, { title: string; description: string }> {
  const descriptions = new Map<string, { title: string; description: string }>();
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith("|") || !line.includes(".ts`")) {
      continue;
    }
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 3) {
      continue;
    }
    const fileMatch = cells[1]?.match(/`([^`]+\.ts)`/);
    const fileName = fileMatch?.[1];
    if (fileName == null || fileName.endsWith(".test.ts")) {
      continue;
    }
    const slug = basename(fileName, ".ts");
    descriptions.set(slug, {
      title: cells[0]?.replace(/`/g, "") ?? titleFromSlug(slug),
      description: cells[2]?.replace(/`/g, "") ?? "Deterministic eval scorer.",
    });
  }
  return descriptions;
}

function readmeMarkdown(): string {
  return readFileSync(scoreReadmePath, "utf8");
}

function readmeSectionFor(slug: string, markdown = readmeMarkdown()): string {
  const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const section = markdown.match(new RegExp(`^# eval/score/${escaped}\\s*\\n([\\s\\S]*?)(?=\\n---\\n|\\n# eval/score/|$)`, "m"));
  if (section?.[0] != null) {
    return section[0].trim();
  }
  return `# eval/score/${slug}\n\nNo README section found. Inspect eval/score/${slug}.ts directly.`;
}

export function evalScorerIndex(): EvalScorerIndexEntry[] {
  const markdown = readmeMarkdown();
  const descriptions = parseReadmeTableDescriptions(markdown);
  return sourceFiles().map((fileName) => {
    const slug = basename(fileName, ".ts");
    const described = descriptions.get(slug);
    const testFile = `${slug}.test.ts`;
    const exampleFile = `${slug}.ts`;
    const hasTest = existsSync(join(scoreDir, testFile));
    const hasExample = existsSync(join(examplesDir, exampleFile));
    return {
      slug,
      title: described?.title ?? titleFromSlug(slug),
      description: described?.description ?? "Deterministic eval scorer.",
      scorer_file: `eval/score/${fileName}`,
      test_file: hasTest ? `eval/score/${testFile}` : null,
      example_command: hasExample ? `npx tsx eval/examples/${exampleFile}` : null,
      verification: hasTest ? `npx vitest run eval/score/${testFile}` : "npm run test -- eval/score",
      resource_uri: `soulforge://eval/scorers/${slug}`,
    };
  }).sort((a, b) => a.slug.localeCompare(b.slug));
}

export function evalScorerDoc(slug: string): EvalScorerDocBundle {
  assertSafeSlug(slug);
  const entry = evalScorerIndex().find((candidate) => candidate.slug === slug);
  if (entry == null) {
    throw new Error(`Eval scorer not found: ${slug}`);
  }
  return {
    ...entry,
    readme_section: readmeSectionFor(slug),
  };
}
