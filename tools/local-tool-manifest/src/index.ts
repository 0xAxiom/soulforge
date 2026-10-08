import { createHash } from "node:crypto";

/**
 * tools/local-tool-manifest — convention-over-configuration manifests for local tool modules.
 *
 * This implements the Hermes research lesson that a growing tool library needs an
 * inspectable auto-discovery surface before it needs a runtime registry. Callers
 * provide the descriptors they discovered from file conventions; this module
 * validates them, sorts them deterministically, and emits a stable manifest that
 * can be reviewed, tested, or placed in model context.
 */

export type LocalToolSideEffect = "read" | "write" | "economic" | "publish" | "admin";

export interface LocalToolDescriptor {
  readonly name: string;
  readonly source_path: string;
  readonly description: string;
  readonly side_effect: LocalToolSideEffect;
  readonly input_schema?: Record<string, unknown> | undefined;
  readonly output_schema?: Record<string, unknown> | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly networks?: readonly string[] | undefined;
  readonly dry_run_default?: boolean | undefined;
}

export interface LocalToolManifestOptions {
  readonly require_schemas?: boolean | undefined;
  readonly require_dry_run_for_side_effects?: boolean | undefined;
  readonly context_tag_allowlist?: readonly string[] | undefined;
}

export interface LocalToolManifestIssue {
  readonly tool: string;
  readonly code:
    | "invalid_name"
    | "invalid_source_path"
    | "duplicate_name"
    | "missing_description"
    | "missing_input_schema"
    | "missing_output_schema"
    | "missing_network_scope"
    | "missing_dry_run_default";
  readonly severity: "warning" | "error";
  readonly message: string;
}

export interface LocalToolManifestEntry extends LocalToolDescriptor {
  readonly tags: readonly string[];
  readonly networks: readonly string[];
  readonly dry_run_default: boolean;
  readonly context_safe: boolean;
  readonly issues: readonly LocalToolManifestIssue[];
}

export interface LocalToolManifest {
  readonly manifest_id: string;
  readonly generated_from: "local-descriptors";
  readonly tool_count: number;
  readonly entries: readonly LocalToolManifestEntry[];
  readonly issues: readonly LocalToolManifestIssue[];
  readonly ready_for_context: boolean;
}

const TOOL_NAME_RE = /^[a-z][a-z0-9-]{1,63}$/;
const DEFAULT_REQUIRE_SCHEMAS = true;
const DEFAULT_REQUIRE_DRY_RUN = true;

export function buildLocalToolManifest(
  descriptors: readonly LocalToolDescriptor[],
  options: LocalToolManifestOptions = {}
): LocalToolManifest {
  const requireSchemas = options.require_schemas ?? DEFAULT_REQUIRE_SCHEMAS;
  const requireDryRun = options.require_dry_run_for_side_effects ?? DEFAULT_REQUIRE_DRY_RUN;
  const allowlist = normalizeList(options.context_tag_allowlist ?? []);
  const seen = new Set<string>();
  const duplicateNames = descriptors
    .map((descriptor) => descriptor.name)
    .filter((name, index, names) => names.indexOf(name) !== index);
  const duplicates = new Set(duplicateNames);

  const entries = descriptors
    .map((descriptor) => {
      const issues = validateDescriptor(descriptor, { requireSchemas, requireDryRun, seen, duplicates });
      const tags = normalizeList(descriptor.tags ?? []);
      const networks = normalizeList(descriptor.networks ?? []);
      const dryRunDefault = descriptor.dry_run_default ?? descriptor.side_effect === "read";
      return {
        ...descriptor,
        tags,
        networks,
        dry_run_default: dryRunDefault,
        context_safe: issues.every((issue) => issue.severity !== "error") && (allowlist.length === 0 || tags.some((tag) => allowlist.includes(tag))),
        issues,
      } satisfies LocalToolManifestEntry;
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const issues = entries.flatMap((entry) => entry.issues);
  const manifestPayload = entries.map((entry) => ({
    name: entry.name,
    source_path: entry.source_path,
    description: entry.description,
    side_effect: entry.side_effect,
    tags: entry.tags,
    networks: entry.networks,
    dry_run_default: entry.dry_run_default,
    input_schema_hash: stableHash(entry.input_schema ?? null),
    output_schema_hash: stableHash(entry.output_schema ?? null),
  }));

  return {
    manifest_id: stableHash(manifestPayload),
    generated_from: "local-descriptors",
    tool_count: entries.length,
    entries,
    issues,
    ready_for_context: issues.every((issue) => issue.severity !== "error"),
  };
}

export function selectContextTools(manifest: LocalToolManifest, limit = 8): readonly LocalToolManifestEntry[] {
  if (limit < 1) throw new Error("limit must be at least 1.");
  return manifest.entries
    .filter((entry) => entry.context_safe)
    .sort((a, b) => sideEffectRank(a.side_effect) - sideEffectRank(b.side_effect) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export function formatLocalToolManifest(manifest: LocalToolManifest, title = "local tool manifest"): string {
  const lines = [`${title}: ${manifest.tool_count} tools, ready=${String(manifest.ready_for_context)}, id=${manifest.manifest_id.slice(0, 12)}`];
  for (const entry of manifest.entries) {
    const issues = entry.issues.length === 0 ? "ok" : entry.issues.map((issue) => issue.code).join(",");
    lines.push(`- ${entry.name} [${entry.side_effect}] ${entry.source_path} context_safe=${String(entry.context_safe)} ${issues}`);
  }
  return lines.join("\n");
}

function validateDescriptor(
  descriptor: LocalToolDescriptor,
  config: { readonly requireSchemas: boolean; readonly requireDryRun: boolean; readonly seen: Set<string>; readonly duplicates: Set<string> }
): LocalToolManifestIssue[] {
  const issues: LocalToolManifestIssue[] = [];
  const tool = descriptor.name || "<unnamed>";
  if (!TOOL_NAME_RE.test(descriptor.name)) {
    issues.push({ tool, code: "invalid_name", severity: "error", message: "Tool names must be kebab-case, start with a letter, and be 2-64 characters." });
  }
  if (config.seen.has(descriptor.name) || config.duplicates.has(descriptor.name)) {
    issues.push({ tool, code: "duplicate_name", severity: "error", message: "Tool names must be unique within the manifest." });
  }
  config.seen.add(descriptor.name);
  if (!isSafeSourcePath(descriptor.source_path)) {
    issues.push({ tool, code: "invalid_source_path", severity: "error", message: "source_path must be a repo-relative tools/... path without traversal." });
  }
  if (descriptor.description.trim().length < 12) {
    issues.push({ tool, code: "missing_description", severity: "warning", message: "Description is too short for model context." });
  }
  if (config.requireSchemas && descriptor.input_schema == null) {
    issues.push({ tool, code: "missing_input_schema", severity: "error", message: "Tool descriptors exposed to agents need an input schema." });
  }
  if (config.requireSchemas && descriptor.output_schema == null) {
    issues.push({ tool, code: "missing_output_schema", severity: "error", message: "Tool descriptors exposed to agents need an output schema." });
  }
  if (descriptor.side_effect === "economic" && (descriptor.networks ?? []).length === 0) {
    issues.push({ tool, code: "missing_network_scope", severity: "error", message: "Economic tools must declare supported networks." });
  }
  if (config.requireDryRun && descriptor.side_effect !== "read" && descriptor.dry_run_default !== true) {
    issues.push({ tool, code: "missing_dry_run_default", severity: "error", message: "Side-effecting tools must default to dry-run before discovery exposure." });
  }
  return issues;
}

function isSafeSourcePath(path: string): boolean {
  return path.startsWith("tools/") && !path.includes("..") && !path.startsWith("/") && path.endsWith(".ts");
}

function normalizeList(values: readonly string[]): readonly string[] {
  return Array.from(new Set(values.map((value) => value.trim().toLowerCase()).filter(Boolean))).sort();
}

function stableHash(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function sideEffectRank(sideEffect: LocalToolSideEffect): number {
  switch (sideEffect) {
    case "read": return 0;
    case "write": return 1;
    case "publish": return 2;
    case "admin": return 3;
    case "economic": return 4;
  }
}
