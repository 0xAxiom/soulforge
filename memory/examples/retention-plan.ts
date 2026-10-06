import { formatRetentionPlan, planMemoryRetention } from "../src/retention-plan.js";

const now = "2026-10-05T12:00:00.000Z";
const day = 86_400_000;

const plan = planMemoryRetention([
  { id: "user-tone", namespace: "profile", tags: ["core"], updatedAt: Date.parse(now) - 120 * day, importance: 0.7 },
  { id: "debug-run-001", namespace: "sessions", updatedAt: Date.parse(now) - 45 * day, importance: 0.2 },
  { id: "temporary-scratch", namespace: "scratch", tags: ["delete"], updatedAt: Date.parse(now) - 2 * day },
  { id: "recent-handoff", namespace: "sessions", updatedAt: Date.parse(now) - day, importance: 0.5 },
], {
  now,
  protectedTags: ["core"],
  deleteTags: ["delete"],
  archiveAfterMs: 14 * day,
  lowImportanceThreshold: 0.3,
  maxRecords: 3,
});

console.log(formatRetentionPlan(plan, "SoulForge memory retention"));
console.log(plan.receipt);
