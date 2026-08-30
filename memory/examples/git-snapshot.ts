import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildGitMemorySnapshot, writeGitMemorySnapshot } from "../src/index.js";

const outputDir = mkdtempSync(join(tmpdir(), "soulforge-git-memory-demo-"));

try {
  const snapshot = buildGitMemorySnapshot(
    [
      {
        id: "preference-tone",
        namespace: "profile",
        title: "Tone Preference",
        text: "User prefers concise reports with receipts over promises.",
        tags: ["profile", "preference"],
        metadata: { learned_from: "explicit_user_request" }
      },
      {
        id: "decision-memory-backend",
        namespace: "decisions",
        value: { choice: "sqlite", reason: "portable local-first storage", reviewed: true },
        tags: ["architecture", "memory"]
      }
    ],
    { generatedAt: new Date("2026-08-30T12:00:00.000Z"), rootFolder: "tracked-memory" }
  );

  const receipt = writeGitMemorySnapshot(outputDir, snapshot);
  console.log(JSON.stringify(receipt, null, 2));
  console.log(readFileSync(join(outputDir, "tracked-memory", "manifest.json"), "utf8"));
} finally {
  rmSync(outputDir, { recursive: true, force: true });
}
