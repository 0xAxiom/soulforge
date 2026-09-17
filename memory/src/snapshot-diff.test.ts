import { describe, expect, it } from "vitest";
import { buildGitMemorySnapshot } from "./git-snapshot.js";
import { diffGitMemorySnapshots, formatGitMemorySnapshotDiff } from "./snapshot-diff.js";

const PREVIOUS_AT = new Date("2026-08-30T12:00:00.000Z");
const CURRENT_AT = new Date("2026-08-31T12:00:00.000Z");

describe("git memory snapshot diffs", () => {
  it("classifies added, removed, modified, and unchanged memory files", () => {
    const previous = buildGitMemorySnapshot(
      [
        { id: "keep", namespace: "profile", text: "stable" },
        { id: "change", namespace: "decisions", text: "old" },
        { id: "remove", namespace: "decisions", text: "gone" }
      ],
      { generatedAt: PREVIOUS_AT }
    );
    const current = buildGitMemorySnapshot(
      [
        { id: "keep", namespace: "profile", text: "stable" },
        { id: "change", namespace: "decisions", text: "new" },
        { id: "add", namespace: "profile", text: "fresh" }
      ],
      { generatedAt: CURRENT_AT }
    );

    const report = diffGitMemorySnapshots(previous.manifest, current.manifest);

    expect(report.changed).toBe(true);
    expect(report.added.map((entry) => entry.record_id)).toEqual(["add"]);
    expect(report.removed.map((entry) => entry.record_id)).toEqual(["remove"]);
    expect(report.modified.map((entry) => entry.record_id)).toEqual(["change"]);
    expect(report.unchanged.map((entry) => entry.record_id)).toEqual(["keep"]);
    expect(report.namespaces).toEqual([
      { namespace: "decisions", added: 0, removed: 1, changed: 1, unchanged: 0 },
      { namespace: "profile", added: 1, removed: 0, changed: 0, unchanged: 1 }
    ]);
  });

  it("renders an operator-readable summary", () => {
    const previous = buildGitMemorySnapshot([{ id: "keep", namespace: "profile", text: "stable" }], { generatedAt: PREVIOUS_AT });
    const current = buildGitMemorySnapshot(
      [
        { id: "keep", namespace: "profile", text: "stable" },
        { id: "new-decision", namespace: "decisions", text: "Use hash manifests." }
      ],
      { generatedAt: CURRENT_AT }
    );

    const formatted = formatGitMemorySnapshotDiff(diffGitMemorySnapshots(previous.manifest, current.manifest), "nightly memory export");

    expect(formatted).toContain("nightly memory export: changed");
    expect(formatted).toContain("files: 1 -> 2 (+1 / -0 / ~0 / =1)");
    expect(formatted).toContain("memory-snapshot/decisions/new-decision.md");
  });

  it("warns about duplicate paths instead of hiding manifest corruption", () => {
    const snapshot = buildGitMemorySnapshot([{ id: "keep", namespace: "profile", text: "stable" }], { generatedAt: PREVIOUS_AT });
    const firstFile = snapshot.manifest.files[0];
    if (firstFile === undefined) throw new Error("Expected manifest file");
    const duplicateCurrent = {
      ...snapshot.manifest,
      files: [...snapshot.manifest.files, firstFile]
    };

    const report = diffGitMemorySnapshots(snapshot.manifest, duplicateCurrent);

    expect(report.issues.map((issue) => issue.code)).toEqual(["duplicate_current_path"]);
    expect(report.changed).toBe(false);
  });
});
