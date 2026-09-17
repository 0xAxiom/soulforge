import type { GitMemorySnapshotManifest } from "./git-snapshot.js";

export type GitMemorySnapshotDiffIssueCode = "duplicate_previous_path" | "duplicate_current_path";

export interface GitMemorySnapshotDiffIssue {
  readonly code: GitMemorySnapshotDiffIssueCode;
  readonly severity: "warn";
  readonly path?: string;
  readonly message: string;
}

export interface GitMemorySnapshotFileChange {
  readonly path: string;
  readonly record_id: string;
  readonly namespace: string;
  readonly previous_sha256?: string;
  readonly current_sha256?: string;
  readonly previous_bytes?: number;
  readonly current_bytes?: number;
}

export interface GitMemorySnapshotNamespaceDiff {
  readonly namespace: string;
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  readonly unchanged: number;
}

export interface GitMemorySnapshotDiffReport {
  readonly report_type: "git_memory_snapshot_diff";
  readonly previous_generated_at: string;
  readonly current_generated_at: string;
  readonly previous_file_count: number;
  readonly current_file_count: number;
  readonly changed: boolean;
  readonly added: readonly GitMemorySnapshotFileChange[];
  readonly removed: readonly GitMemorySnapshotFileChange[];
  readonly modified: readonly GitMemorySnapshotFileChange[];
  readonly unchanged: readonly GitMemorySnapshotFileChange[];
  readonly namespaces: readonly GitMemorySnapshotNamespaceDiff[];
  readonly issues: readonly GitMemorySnapshotDiffIssue[];
}

interface ManifestFile {
  readonly path: string;
  readonly record_id: string;
  readonly namespace: string;
  readonly content_sha256?: string;
  readonly sha256: string;
  readonly bytes: number;
}

/**
 * Compare two git-trackable memory manifests without reading file bodies.
 * This is side-effect free, deterministic, and suitable for pre-commit memory drift review.
 */
export function diffGitMemorySnapshots(
  previous: GitMemorySnapshotManifest,
  current: GitMemorySnapshotManifest
): GitMemorySnapshotDiffReport {
  const issues: GitMemorySnapshotDiffIssue[] = [];
  const previousIndex = indexFiles(previous.files, "previous", issues);
  const currentIndex = indexFiles(current.files, "current", issues);
  const paths = [...new Set([...previousIndex.keys(), ...currentIndex.keys()])].sort();

  const added: GitMemorySnapshotFileChange[] = [];
  const removed: GitMemorySnapshotFileChange[] = [];
  const modified: GitMemorySnapshotFileChange[] = [];
  const unchanged: GitMemorySnapshotFileChange[] = [];

  for (const path of paths) {
    const before = previousIndex.get(path);
    const after = currentIndex.get(path);
    if (before === undefined && after !== undefined) {
      added.push(changeFromCurrent(after));
      continue;
    }
    if (before !== undefined && after === undefined) {
      removed.push(changeFromPrevious(before));
      continue;
    }
    if (before !== undefined && after !== undefined) {
      const change = changeFromBoth(before, after);
      if (stableContentSha(before) === stableContentSha(after) && before.record_id === after.record_id && before.namespace === after.namespace) {
        unchanged.push(change);
      } else {
        modified.push(change);
      }
    }
  }

  return {
    report_type: "git_memory_snapshot_diff",
    previous_generated_at: previous.generated_at,
    current_generated_at: current.generated_at,
    previous_file_count: previous.file_count,
    current_file_count: current.file_count,
    changed: added.length > 0 || removed.length > 0 || modified.length > 0,
    added,
    removed,
    modified,
    unchanged,
    namespaces: summarizeNamespaces([...added.map((entry) => [entry, "added"] as const), ...removed.map((entry) => [entry, "removed"] as const), ...modified.map((entry) => [entry, "changed"] as const), ...unchanged.map((entry) => [entry, "unchanged"] as const)]),
    issues
  };
}

export function formatGitMemorySnapshotDiff(report: GitMemorySnapshotDiffReport, label = "memory snapshot diff"): string {
  const lines = [
    `${label}: ${report.changed ? "changed" : "unchanged"}`,
    `window: ${report.previous_generated_at} -> ${report.current_generated_at}`,
    `files: ${String(report.previous_file_count)} -> ${String(report.current_file_count)} (+${String(report.added.length)} / -${String(report.removed.length)} / ~${String(report.modified.length)} / =${String(report.unchanged.length)})`
  ];

  if (report.namespaces.length > 0) {
    lines.push("namespaces:");
    for (const namespace of report.namespaces) {
      lines.push(`- ${namespace.namespace}: +${String(namespace.added)} -${String(namespace.removed)} ~${String(namespace.changed)} =${String(namespace.unchanged)}`);
    }
  }

  appendChangeSection(lines, "added", report.added);
  appendChangeSection(lines, "removed", report.removed);
  appendChangeSection(lines, "modified", report.modified);

  if (report.issues.length > 0) {
    lines.push("issues:");
    for (const issue of report.issues) {
      lines.push(`- ${issue.code}: ${issue.message}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

function indexFiles(
  files: readonly ManifestFile[],
  side: "previous" | "current",
  issues: GitMemorySnapshotDiffIssue[]
): Map<string, ManifestFile> {
  const map = new Map<string, ManifestFile>();
  for (const file of files) {
    if (map.has(file.path)) {
      issues.push({
        code: side === "previous" ? "duplicate_previous_path" : "duplicate_current_path",
        severity: "warn",
        path: file.path,
        message: `${side} manifest contains duplicate path '${file.path}'. First entry was used.`
      });
      continue;
    }
    map.set(file.path, file);
  }
  return map;
}

function changeFromCurrent(file: ManifestFile): GitMemorySnapshotFileChange {
  return {
    path: file.path,
    record_id: file.record_id,
    namespace: file.namespace,
    current_sha256: file.sha256,
    current_bytes: file.bytes
  };
}

function changeFromPrevious(file: ManifestFile): GitMemorySnapshotFileChange {
  return {
    path: file.path,
    record_id: file.record_id,
    namespace: file.namespace,
    previous_sha256: file.sha256,
    previous_bytes: file.bytes
  };
}

function changeFromBoth(previous: ManifestFile, current: ManifestFile): GitMemorySnapshotFileChange {
  return {
    path: current.path,
    record_id: current.record_id,
    namespace: current.namespace,
    previous_sha256: previous.sha256,
    current_sha256: current.sha256,
    previous_bytes: previous.bytes,
    current_bytes: current.bytes
  };
}

function summarizeNamespaces(
  entries: readonly (readonly [GitMemorySnapshotFileChange, "added" | "removed" | "changed" | "unchanged"])[]
): GitMemorySnapshotNamespaceDiff[] {
  const summary = new Map<string, { added: number; removed: number; changed: number; unchanged: number }>();
  for (const [entry, kind] of entries) {
    const current = summary.get(entry.namespace) ?? { added: 0, removed: 0, changed: 0, unchanged: 0 };
    current[kind] += 1;
    summary.set(entry.namespace, current);
  }
  return [...summary.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([namespace, counts]) => ({ namespace, ...counts }));
}

function appendChangeSection(lines: string[], title: string, changes: readonly GitMemorySnapshotFileChange[]): void {
  if (changes.length === 0) return;
  lines.push(`${title}:`);
  for (const change of changes) {
    lines.push(`- ${change.path} (${change.record_id})`);
  }
}

function stableContentSha(file: ManifestFile): string {
  return file.content_sha256 ?? file.sha256;
}
