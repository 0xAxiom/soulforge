import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import type { JsonObject, JsonValue, MemoryRecordProvenance } from "./types.js";

export interface GitMemoryRecord {
  readonly id: string;
  readonly namespace?: string;
  readonly title?: string;
  readonly text?: string;
  readonly value?: JsonValue;
  readonly tags?: readonly string[];
  readonly metadata?: JsonObject;
  readonly provenance?: Partial<MemoryRecordProvenance>;
}

export interface GitMemorySnapshotOptions {
  /** Top-level folder inside the target directory. Default: memory-snapshot. */
  readonly rootFolder?: string;
  /** Stable timestamp for the manifest. Defaults to the current time. */
  readonly generatedAt?: Date;
}

export interface GitMemorySnapshotFile {
  readonly path: string;
  readonly record_id: string;
  readonly namespace: string;
  readonly content_sha256: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly content: string;
}

export interface GitMemorySnapshotIssue {
  readonly code: "empty_record_id" | "empty_record_body" | "duplicate_path";
  readonly record_id?: string;
  readonly path?: string;
  readonly message: string;
}

export interface GitMemorySnapshotManifest {
  readonly schema_version: "git-memory-snapshot.v1";
  readonly generated_at: string;
  readonly file_count: number;
  readonly files: readonly Omit<GitMemorySnapshotFile, "content">[];
}

export interface GitMemorySnapshot {
  readonly ok: boolean;
  readonly manifest: GitMemorySnapshotManifest;
  readonly files: readonly GitMemorySnapshotFile[];
  readonly issues: readonly GitMemorySnapshotIssue[];
}

export interface WriteGitMemorySnapshotReceipt {
  readonly receipt_type: "git_memory_snapshot_write";
  readonly root_dir: string;
  readonly manifest_path: string;
  readonly file_count: number;
  readonly total_bytes: number;
  readonly issues: readonly GitMemorySnapshotIssue[];
}

/**
 * Render memory records as deterministic Markdown files that can be committed to git.
 * This is a side-effect-free transform; call writeGitMemorySnapshot only after reviewing
 * the returned file list and issues.
 */
export function buildGitMemorySnapshot(
  records: readonly GitMemoryRecord[],
  options: GitMemorySnapshotOptions = {}
): GitMemorySnapshot {
  const generatedAt = (options.generatedAt ?? new Date()).toISOString();
  const rootFolder = sanitizePathSegment(options.rootFolder ?? "memory-snapshot");
  const issues: GitMemorySnapshotIssue[] = [];
  const files: GitMemorySnapshotFile[] = [];
  const seenPaths = new Set<string>();

  for (const record of records) {
    const id = record.id.trim();
    if (id.length === 0) {
      issues.push({ code: "empty_record_id", message: "Memory snapshot records need non-empty ids." });
      continue;
    }

    const body = recordBody(record);
    if (body.length === 0) {
      issues.push({ code: "empty_record_body", record_id: id, message: `Record ${id} has no text or JSON value to snapshot.` });
      continue;
    }

    const namespace = sanitizePathSegment(record.namespace ?? "default");
    const path = `${rootFolder}/${namespace}/${slugify(id)}.md`;
    if (seenPaths.has(path)) {
      issues.push({ code: "duplicate_path", record_id: id, path, message: `Multiple records map to ${path}.` });
      continue;
    }
    seenPaths.add(path);

    const content = renderRecordMarkdown(record, id, namespace, generatedAt, body);
    files.push({
      path,
      record_id: id,
      namespace,
      content_sha256: sha256(body),
      sha256: sha256(content),
      bytes: Buffer.byteLength(content, "utf8"),
      content
    });
  }

  const manifest: GitMemorySnapshotManifest = {
    schema_version: "git-memory-snapshot.v1",
    generated_at: generatedAt,
    file_count: files.length,
    files: files.map((file) => ({
      path: file.path,
      record_id: file.record_id,
      namespace: file.namespace,
      content_sha256: file.content_sha256,
      sha256: file.sha256,
      bytes: file.bytes
    }))
  };

  return { ok: issues.length === 0, manifest, files, issues };
}

export function writeGitMemorySnapshot(rootDir: string, snapshot: GitMemorySnapshot): WriteGitMemorySnapshotReceipt {
  const totalBytes = snapshot.files.reduce((sum, file) => sum + file.bytes, 0);
  for (const file of snapshot.files) {
    const fullPath = join(rootDir, file.path);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, file.content, "utf8");
  }
  const manifestRoot = snapshot.files[0]?.path.split("/")[0] ?? "memory-snapshot";
  const manifestPath = join(rootDir, manifestRoot, "manifest.json");
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, `${JSON.stringify(snapshot.manifest, null, 2)}\n`, "utf8");

  return {
    receipt_type: "git_memory_snapshot_write",
    root_dir: rootDir,
    manifest_path: manifestPath,
    file_count: snapshot.files.length,
    total_bytes: totalBytes,
    issues: snapshot.issues
  };
}

function renderRecordMarkdown(record: GitMemoryRecord, id: string, namespace: string, generatedAt: string, body: string): string {
  const tags = [...(record.tags ?? [])].map((tag) => tag.trim()).filter(Boolean).sort();
  const title = record.title?.trim() || id;
  const lines = [
    "---",
    `schema_version: git-memory-record.v1`,
    `id: ${yamlString(id)}`,
    `namespace: ${yamlString(namespace)}`,
    `generated_at: ${yamlString(generatedAt)}`,
    `tags: [${tags.map(yamlString).join(", ")}]`,
    `content_sha256: ${yamlString(sha256(body))}`,
    "---",
    "",
    `# ${title}`,
    "",
    body
  ];

  if (record.metadata !== undefined) {
    lines.push("", "## Metadata", "", "```json", stableJson(record.metadata), "```");
  }
  if (record.provenance !== undefined) {
    lines.push("", "## Provenance", "", "```json", stableJson(record.provenance), "```");
  }

  return `${lines.join("\n")}\n`;
}

function recordBody(record: GitMemoryRecord): string {
  if (record.text !== undefined && record.text.trim().length > 0) return record.text.trim();
  if (record.value !== undefined) return ["```json", stableJson(record.value), "```"].join("\n");
  return "";
}

function stableJson(value: JsonValue | Partial<MemoryRecordProvenance>): string {
  return JSON.stringify(sortJson(value), null, 2);
}

function sortJson(value: JsonValue | Partial<MemoryRecordProvenance>): JsonValue {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value !== null && typeof value === "object") {
    const sorted: Record<string, JsonValue> = {};
    for (const [key, child] of Object.entries(value).sort(([left], [right]) => left.localeCompare(right))) {
      sorted[key] = sortJson(child);
    }
    return sorted;
  }
  return value;
}

function slugify(value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug.length === 0 ? "memory-record" : slug.slice(0, 120);
}

function sanitizePathSegment(value: string): string {
  return slugify(value.replace(/\.+/g, "-"));
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function yamlString(value: string): string {
  return JSON.stringify(value);
}
