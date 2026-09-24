import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export type EndpointPrimitiveKind = "src" | "example" | "template";

export interface EndpointPrimitiveIndexEntry {
  readonly slug: string;
  readonly kind: EndpointPrimitiveKind;
  readonly title: string;
  readonly description: string;
  readonly path: string;
  readonly test_file: string | null;
  readonly example_command: string | null;
  readonly verification: string;
  readonly resource_uri: string;
}

export interface EndpointPrimitiveDocBundle extends EndpointPrimitiveIndexEntry {
  readonly readme_row: string | null;
  readonly readme_section: string | null;
  readonly exported_symbols: readonly string[];
  readonly files: readonly string[];
}

const repoRoot = resolve(new URL("../../../..", import.meta.url).pathname);
const endpointsRoot = join(repoRoot, "endpoints");
const srcDir = join(endpointsRoot, "src");
const examplesDir = join(endpointsRoot, "examples");
const templatesDir = join(endpointsRoot, "templates");
const readmePath = join(endpointsRoot, "README.md");

const hiddenSrcFiles = new Set(["index.ts", "contracts.ts"]);
const hiddenExampleFiles = new Set(["workflow-shape.ts"]);

function assertSafeSlug(slug: string): void {
  if (!/^[a-z0-9-]+$/.test(slug)) {
    throw new Error("Endpoint primitive slug must be kebab-case.");
  }
}

function titleFromSlug(slug: string): string {
  return slug.split("-").map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`).join(" ");
}

function readmeMarkdown(): string {
  return readFileSync(readmePath, "utf8");
}

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir).filter((entry) => statSync(join(dir, entry)).isFile()).sort();
}

function parseReadmeRows(markdown: string): Map<string, { readonly title: string; readonly description: string; readonly row: string }> {
  const rows = new Map<string, { readonly title: string; readonly description: string; readonly row: string }>();
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith("|") || !line.includes("`") || !line.includes(" | ")) {
      continue;
    }
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 3) {
      continue;
    }
    const pathMatch = cells[1]?.match(/`([^`]+)`/);
    const documentedPath = pathMatch?.[1];
    if (documentedPath == null || !documentedPath.startsWith("src/") && !documentedPath.startsWith("examples/") && !documentedPath.startsWith("templates/")) {
      continue;
    }
    const slug = slugFromDocumentedPath(documentedPath);
    rows.set(slug, {
      title: cells[0]?.replace(/`/g, "") ?? titleFromSlug(slug),
      description: cells[2]?.replace(/`/g, "") ?? "SoulForge endpoint primitive.",
      row: raw,
    });
  }
  return rows;
}

function slugFromDocumentedPath(documentedPath: string): string {
  if (documentedPath.startsWith("examples/")) {
    return documentedPath.split("/")[1] ?? basename(documentedPath).replace(/\.(ts|md)$/, "");
  }
  return basename(documentedPath).replace(/\.(ts|md)$/, "");
}

function sourceEntries(rows: Map<string, { readonly title: string; readonly description: string; readonly row: string }>): EndpointPrimitiveIndexEntry[] {
  return listFiles(srcDir)
    .filter((fileName) => fileName.endsWith(".ts") && !fileName.endsWith(".test.ts") && !hiddenSrcFiles.has(fileName))
    .map((fileName) => {
      const slug = basename(fileName, ".ts");
      const row = rows.get(slug);
      const testFile = `${slug}.test.ts`;
      return {
        slug,
        kind: "src" as const,
        title: row?.title ?? titleFromSlug(slug),
        description: row?.description ?? "SoulForge endpoint source primitive.",
        path: `endpoints/src/${fileName}`,
        test_file: existsSync(join(srcDir, testFile)) ? `endpoints/src/${testFile}` : null,
        example_command: existsSync(join(examplesDir, fileName)) ? `npx tsx endpoints/examples/${fileName}` : null,
        verification: existsSync(join(srcDir, testFile)) ? `npx vitest run endpoints/src/${testFile}` : "npm run test -- endpoints/src",
        resource_uri: `soulforge://endpoints/primitives/${slug}`,
      };
    });
}

function exampleEntries(rows: Map<string, { readonly title: string; readonly description: string; readonly row: string }>): EndpointPrimitiveIndexEntry[] {
  const directoryExamples = readdirSync(examplesDir)
    .filter((entry) => statSync(join(examplesDir, entry)).isDirectory())
    .map((slug) => {
      const row = rows.get(slug);
      const testPath = join(examplesDir, slug, "__tests__");
      const demoPath = join(examplesDir, slug, "demo.ts");
      const srcDemoPath = join(examplesDir, slug, "src", "demo.ts");
      return {
        slug,
        kind: "example" as const,
        title: row?.title ?? titleFromSlug(slug),
        description: row?.description ?? "SoulForge endpoint example.",
        path: `endpoints/examples/${slug}/`,
        test_file: existsSync(testPath) ? `endpoints/examples/${slug}/__tests__/` : null,
        example_command: existsSync(demoPath) ? `npx tsx endpoints/examples/${slug}/demo.ts` : existsSync(srcDemoPath) ? `npx tsx endpoints/examples/${slug}/src/demo.ts` : null,
        verification: existsSync(testPath) ? `npx vitest run endpoints/examples/${slug}` : "npm run test -- endpoints",
        resource_uri: `soulforge://endpoints/primitives/${slug}`,
      };
    });

  const fileExamples = listFiles(examplesDir)
    .filter((fileName) => fileName.endsWith(".ts") && !hiddenExampleFiles.has(fileName))
    .map((fileName) => {
      const slug = basename(fileName, ".ts");
      const row = rows.get(slug);
      return {
        slug,
        kind: "example" as const,
        title: row?.title ?? titleFromSlug(slug),
        description: row?.description ?? "SoulForge endpoint runnable example.",
        path: `endpoints/examples/${fileName}`,
        test_file: null,
        example_command: `npx tsx endpoints/examples/${fileName}`,
        verification: `npx tsx endpoints/examples/${fileName}`,
        resource_uri: `soulforge://endpoints/primitives/${slug}`,
      };
    });

  return [...directoryExamples, ...fileExamples];
}

function templateEntries(rows: Map<string, { readonly title: string; readonly description: string; readonly row: string }>): EndpointPrimitiveIndexEntry[] {
  return listFiles(templatesDir)
    .filter((fileName) => fileName.endsWith(".md"))
    .map((fileName) => {
      const slug = basename(fileName, ".md").replace(/-endpoint$/, "");
      const row = rows.get(slug) ?? rows.get(basename(fileName, ".md"));
      return {
        slug,
        kind: "template" as const,
        title: row?.title ?? titleFromSlug(slug),
        description: row?.description ?? "Copyable endpoint template.",
        path: `endpoints/templates/${fileName}`,
        test_file: null,
        example_command: null,
        verification: "template-doc only; pair with the matching src boundary test before shipping",
        resource_uri: `soulforge://endpoints/primitives/${slug}`,
      };
    });
}

function exportedSymbolsFor(entry: EndpointPrimitiveIndexEntry): readonly string[] {
  if (entry.kind !== "src" || !entry.path.endsWith(".ts")) {
    return [];
  }
  const indexSource = readFileSync(join(srcDir, "index.ts"), "utf8");
  const moduleName = basename(entry.path, ".ts").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exportPattern = new RegExp(`export\\s+(?:type\\s+)?\\{([^}]*)\\}\\s+from\\s+\"\\./${moduleName}\\.js\"`, "g");
  const symbols: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = exportPattern.exec(indexSource)) !== null) {
    for (const symbol of (match[1] ?? "").split(",").map((part) => part.trim()).filter(Boolean)) {
      symbols.push(symbol.split(/\s+as\s+/)[0]?.trim() ?? symbol);
    }
  }
  return [...new Set(symbols)].sort();
}

function readmeSectionFor(entry: EndpointPrimitiveIndexEntry): string | null {
  if (entry.kind === "template") {
    return readFileSync(join(repoRoot, entry.path), "utf8");
  }
  if (entry.path.endsWith("/")) {
    const readme = join(repoRoot, entry.path, "README.md");
    return existsSync(readme) ? readFileSync(readme, "utf8") : null;
  }
  return null;
}

function filesFor(entry: EndpointPrimitiveIndexEntry): readonly string[] {
  const absolute = join(repoRoot, entry.path);
  if (entry.path.endsWith("/") && existsSync(absolute)) {
    return readdirSync(absolute).sort().map((fileName) => `${entry.path}${fileName}`);
  }
  return [entry.path];
}

export function endpointPrimitiveIndex(): EndpointPrimitiveIndexEntry[] {
  const rows = parseReadmeRows(readmeMarkdown());
  return [...sourceEntries(rows), ...exampleEntries(rows), ...templateEntries(rows)]
    .sort((a, b) => `${a.slug}:${a.kind}`.localeCompare(`${b.slug}:${b.kind}`));
}

export function endpointPrimitiveDoc(slug: string): EndpointPrimitiveDocBundle {
  assertSafeSlug(slug);
  const rows = parseReadmeRows(readmeMarkdown());
  const matches = endpointPrimitiveIndex().filter((candidate) => candidate.slug === slug);
  const entry = matches.find((candidate) => candidate.kind === "src") ?? matches[0];
  if (entry == null) {
    throw new Error(`Endpoint primitive not found: ${slug}`);
  }

  return {
    ...entry,
    readme_row: rows.get(slug)?.row ?? null,
    readme_section: readmeSectionFor(entry),
    exported_symbols: exportedSymbolsFor(entry),
    files: filesFor(entry),
  };
}
