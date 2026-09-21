import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export interface MemoryModuleIndexEntry {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly source_file: string;
  readonly test_file: string | null;
  readonly example_command: string | null;
  readonly resource_uri: string;
  readonly verification: string;
}

export interface MemoryModuleDocBundle extends MemoryModuleIndexEntry {
  readonly readme_row: string | null;
  readonly exported_symbols: readonly string[];
}

const repoRoot = resolve(new URL("../../../..", import.meta.url).pathname);
const srcDir = join(repoRoot, "memory", "src");
const examplesDir = join(repoRoot, "memory", "examples");
const readmePath = join(repoRoot, "memory", "README.md");

const hiddenSourceFiles = new Set([
  "index.ts",
  "types.ts",
]);

function assertSafeSlug(slug: string): void {
  if (!/^[a-z0-9-]+$/.test(slug)) {
    throw new Error("Memory module slug must be kebab-case.");
  }
}

function titleFromSlug(slug: string): string {
  return slug
    .split("-")
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function sourceFiles(): string[] {
  return readdirSync(srcDir)
    .filter((entry) => {
      const abs = join(srcDir, entry);
      return statSync(abs).isFile()
        && entry.endsWith(".ts")
        && !entry.endsWith(".test.ts")
        && !hiddenSourceFiles.has(entry);
    })
    .sort();
}

function readmeMarkdown(): string {
  return readFileSync(readmePath, "utf8");
}

function parseReadmeRows(markdown: string): Map<string, { readonly title: string; readonly description: string; readonly row: string }> {
  const rows = new Map<string, { readonly title: string; readonly description: string; readonly row: string }>();
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith("|") || !line.includes("`src/") || !line.includes(".ts`")) {
      continue;
    }

    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 3) {
      continue;
    }

    const fileMatch = cells[1]?.match(/`src\/([^`]+\.ts)`/);
    const fileName = fileMatch?.[1];
    if (fileName == null || fileName.endsWith(".test.ts")) {
      continue;
    }

    const slug = basename(fileName, ".ts");
    rows.set(slug, {
      title: cells[0]?.replace(/`/g, "") ?? titleFromSlug(slug),
      description: cells[2]?.replace(/`/g, "") ?? "SoulForge memory primitive.",
      row: raw,
    });
  }
  return rows;
}

function exportedSymbolsFor(fileName: string): readonly string[] {
  const indexSource = readFileSync(join(srcDir, "index.ts"), "utf8");
  const moduleName = basename(fileName, ".ts").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exportPattern = new RegExp(`export\\s+(?:type\\s+)?\\{([^}]*)\\}\\s+from\\s+\"\\./${moduleName}\\.js\"`, "g");
  const directExportPattern = new RegExp(`export\\s+\\{\\s*([^}]*)\\s*\\}\\s+from\\s+\"\\./${moduleName}\\.js\"`, "g");
  const symbols: string[] = [];

  for (const pattern of [exportPattern, directExportPattern]) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(indexSource)) !== null) {
      const exported = match[1] ?? "";
      for (const symbol of exported.split(",").map((part) => part.trim()).filter(Boolean)) {
        symbols.push(symbol.split(/\s+as\s+/)[0]?.trim() ?? symbol);
      }
    }
  }

  return [...new Set(symbols)].sort();
}

export function memoryModuleIndex(): MemoryModuleIndexEntry[] {
  const rows = parseReadmeRows(readmeMarkdown());
  return sourceFiles().map((fileName) => {
    const slug = basename(fileName, ".ts");
    const readmeRow = rows.get(slug);
    const testFile = `${slug}.test.ts`;
    const exampleFile = `${slug}.ts`;
    const hasTest = existsSync(join(srcDir, testFile));
    const hasExample = existsSync(join(examplesDir, exampleFile));

    return {
      slug,
      title: readmeRow?.title ?? titleFromSlug(slug),
      description: readmeRow?.description ?? "SoulForge memory primitive.",
      source_file: `memory/src/${fileName}`,
      test_file: hasTest ? `memory/src/${testFile}` : null,
      example_command: hasExample ? `npx tsx memory/examples/${exampleFile}` : null,
      resource_uri: `soulforge://memory/modules/${slug}`,
      verification: hasTest ? `npx vitest run memory/src/${testFile}` : "npm run test -- memory",
    };
  }).sort((a, b) => a.slug.localeCompare(b.slug));
}

export function memoryModuleDoc(slug: string): MemoryModuleDocBundle {
  assertSafeSlug(slug);
  const entry = memoryModuleIndex().find((candidate) => candidate.slug === slug);
  if (entry == null) {
    throw new Error(`Memory module not found: ${slug}`);
  }

  const rows = parseReadmeRows(readmeMarkdown());
  return {
    ...entry,
    readme_row: rows.get(slug)?.row ?? null,
    exported_symbols: exportedSymbolsFor(`${slug}.ts`),
  };
}
