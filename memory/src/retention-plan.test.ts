import { describe, expect, it } from "vitest";
import { formatRetentionPlan, planMemoryRetention } from "./retention-plan.js";

const now = "2026-10-05T12:00:00.000Z";
const day = 86_400_000;

describe("retention-plan", () => {
  it("plans keep/archive/delete decisions without mutating storage", () => {
    const plan = planMemoryRetention([
      { id: "core", namespace: "profile", updatedAt: Date.parse(now) - 40 * day, tags: ["core"], importance: 0.2 },
      { id: "stale-low", namespace: "sessions", updatedAt: Date.parse(now) - 31 * day, importance: 0.1 },
      { id: "expired", namespace: "sessions", expiresAt: Date.parse(now) - day, importance: 0.9 },
      { id: "recent", namespace: "sessions", updatedAt: Date.parse(now) - day, importance: 0.4 },
    ], {
      now,
      archiveAfterMs: 14 * day,
      defaultTtlMs: 60 * day,
      lowImportanceThreshold: 0.3,
      protectedTags: ["core"],
    });

    expect(plan.keep_count).toBe(2);
    expect(plan.archive_count).toBe(1);
    expect(plan.delete_count).toBe(1);
    expect(plan.decisions.find((decision) => decision.record.id === "core")?.reason_codes).toContain("protected_tag");
    expect(plan.decisions.find((decision) => decision.record.id === "stale-low")?.action).toBe("archive");
    expect(plan.decisions.find((decision) => decision.record.id === "expired")?.action).toBe("delete");
    expect(plan.receipt.receipt_type).toBe("memory_retention_plan");
  });

  it("archives overflow keepers when maxRecords is exceeded", () => {
    const plan = planMemoryRetention([
      { id: "old", updatedAt: Date.parse(now) - 10 * day, importance: 0.4 },
      { id: "important", updatedAt: Date.parse(now) - 9 * day, importance: 0.9 },
      { id: "new", updatedAt: Date.parse(now) - day, importance: 0.3 },
    ], { now, maxRecords: 2 });

    expect(plan.keep_count).toBe(2);
    expect(plan.archive_count).toBe(1);
    expect(plan.decisions.find((decision) => decision.record.id === "old")?.reason_codes).toContain("max_records_overflow");
  });

  it("formats a compact operator report", () => {
    const plan = planMemoryRetention([{ id: "a", updatedAt: now }], { now });
    expect(formatRetentionPlan(plan, "demo retention")).toContain("demo retention: keep=1 archive=0 delete=0");
  });
});
