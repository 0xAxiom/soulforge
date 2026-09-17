import { buildGitMemorySnapshot, diffGitMemorySnapshots, formatGitMemorySnapshotDiff } from "../src/index.js";

const previous = buildGitMemorySnapshot(
  [
    { id: "preference-tone", namespace: "profile", text: "User prefers concise reports with receipts." },
    { id: "decision-memory-backend", namespace: "decisions", value: { choice: "sqlite", reason: "local-first" } }
  ],
  { generatedAt: new Date("2026-08-30T12:00:00.000Z"), rootFolder: "tracked-memory" }
);

const current = buildGitMemorySnapshot(
  [
    { id: "preference-tone", namespace: "profile", text: "User prefers concise reports with receipts." },
    { id: "decision-memory-backend", namespace: "decisions", value: { choice: "sqlite", reason: "portable local-first storage" } },
    { id: "procedure-snapshot-review", namespace: "procedures", text: "Review snapshot diffs before committing memory exports." }
  ],
  { generatedAt: new Date("2026-08-31T12:00:00.000Z"), rootFolder: "tracked-memory" }
);

const report = diffGitMemorySnapshots(previous.manifest, current.manifest);
console.log(formatGitMemorySnapshotDiff(report, "tracked memory"));
