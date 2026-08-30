import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildGitMemorySnapshot, writeGitMemorySnapshot } from "./git-snapshot.js";

const GENERATED_AT = new Date("2026-08-30T12:00:00.000Z");

describe("git memory snapshots", () => {
  it("renders deterministic markdown files and manifest entries", () => {
    const snapshot = buildGitMemorySnapshot(
      [
        {
          id: "Preference: Tone",
          namespace: "profile",
          title: "Tone Preference",
          text: "User prefers concise, receipt-backed updates.",
          tags: ["profile", "preference"],
          metadata: { source: "explicit", priority: 1 }
        }
      ],
      { generatedAt: GENERATED_AT }
    );

    expect(snapshot.ok).toBe(true);
    expect(snapshot.issues).toEqual([]);
    expect(snapshot.manifest).toMatchObject({
      schema_version: "git-memory-snapshot.v1",
      generated_at: "2026-08-30T12:00:00.000Z",
      file_count: 1
    });
    expect(snapshot.files[0]?.path).toBe("memory-snapshot/profile/preference-tone.md");
    expect(snapshot.files[0]?.content).toContain("# Tone Preference");
    expect(snapshot.files[0]?.content).toContain("User prefers concise, receipt-backed updates.");
    expect(snapshot.files[0]?.content).toContain('tags: ["preference", "profile"]');
    expect(snapshot.files[0]?.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("fails closed on blank bodies and duplicate paths", () => {
    const snapshot = buildGitMemorySnapshot(
      [
        { id: "" },
        { id: "same-id", text: "first" },
        { id: "same id", text: "second" },
        { id: "empty", text: "  " }
      ],
      { generatedAt: GENERATED_AT }
    );

    expect(snapshot.ok).toBe(false);
    expect(snapshot.files.map((file) => file.record_id)).toEqual(["same-id"]);
    expect(snapshot.issues.map((issue) => issue.code)).toEqual(["empty_record_id", "duplicate_path", "empty_record_body"]);
  });

  it("writes snapshot files and a manifest with a replayable receipt", () => {
    const dir = mkdtempSync(join(tmpdir(), "soulforge-git-memory-"));
    try {
      const snapshot = buildGitMemorySnapshot([{ id: "decision-1", namespace: "decisions", value: { choice: "sqlite", reason: "portable" } }], {
        generatedAt: GENERATED_AT,
        rootFolder: "tracked-memory"
      });

      const receipt = writeGitMemorySnapshot(dir, snapshot);
      const filePath = join(dir, "tracked-memory", "decisions", "decision-1.md");
      const manifestPath = join(dir, "tracked-memory", "manifest.json");

      expect(receipt).toMatchObject({
        receipt_type: "git_memory_snapshot_write",
        root_dir: dir,
        manifest_path: manifestPath,
        file_count: 1
      });
      expect(readFileSync(filePath, "utf8")).toContain('"choice": "sqlite"');
      expect(JSON.parse(readFileSync(manifestPath, "utf8"))).toMatchObject({ file_count: 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
