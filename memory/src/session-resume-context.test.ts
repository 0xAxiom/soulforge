import { describe, expect, it } from "vitest";
import { buildSessionResumeContext, renderSessionResumeContext } from "./session-resume-context.js";
import type { SessionRecord } from "./session-store.js";

function session(overrides: Partial<SessionRecord> & Pick<SessionRecord, "sessionId" | "transcript">): SessionRecord {
  return {
    sessionId: overrides.sessionId,
    parentSessionId: overrides.parentSessionId ?? null,
    rootSessionId: overrides.rootSessionId ?? overrides.sessionId,
    lineageDepth: overrides.lineageDepth ?? 0,
    transcript: overrides.transcript,
    state: overrides.state ?? {},
    tags: overrides.tags ?? [],
    metadata: overrides.metadata ?? {},
    savedAt: overrides.savedAt ?? "2026-01-01T00:00:00.000Z",
    expiresAt: overrides.expiresAt ?? null,
    turnCount: overrides.turnCount ?? overrides.transcript.length
  };
}

describe("buildSessionResumeContext", () => {
  it("renders root-to-leaf session lineage with deterministic state and turns", () => {
    const receipt = buildSessionResumeContext([
      session({
        sessionId: "child",
        parentSessionId: "root",
        rootSessionId: "root",
        lineageDepth: 1,
        savedAt: "2026-01-01T00:01:00.000Z",
        state: { step: "draft", count: 2 },
        transcript: [{ role: "assistant", content: "Draft ready.", at: "2026-01-01T00:01:00Z" }]
      }),
      session({
        sessionId: "root",
        lineageDepth: 0,
        metadata: { model: "sonnet", soul: "research" },
        state: { query: "x402" },
        transcript: [{ role: "user", content: "Research x402." }]
      })
    ]);

    expect(receipt.ok).toBe(true);
    expect(receipt.lineage_session_ids).toEqual(["root", "child"]);
    expect(receipt.included_states[1]?.state).toEqual({ step: "draft", count: 2 });
    expect(receipt.included_turns.map(turn => `${turn.session_id}:${turn.role}`)).toEqual(["root:user", "child:assistant"]);

    const rendered = renderSessionResumeContext(receipt);
    expect(rendered).toContain("lineage: root -> child");
    expect(rendered).toContain('state: {"count":2,"step":"draft"}');
    expect(rendered).toContain("- [0] assistant @ 2026-01-01T00:01:00Z: Draft ready.");
  });

  it("fails closed for invalid budgets and empty lineages", () => {
    expect(buildSessionResumeContext([], { maxChars: 100 }).issues[0]?.code).toBe("empty_lineage");
    expect(buildSessionResumeContext([session({ sessionId: "s", transcript: [] })], { maxChars: 0 }).issues[0]?.code).toBe("invalid_max_chars");
  });

  it("records deterministic skip receipts when the resume context budget is exhausted", () => {
    const receipt = buildSessionResumeContext([
      session({
        sessionId: "s",
        state: { compact: true },
        transcript: [
          { role: "user", content: "first turn fits" },
          { role: "assistant", content: "second turn should be skipped because the tiny budget is already gone" }
        ]
      })
    ], { maxChars: 115, includeMetadata: false });

    expect(receipt.skipped_items.some(item => item.reason === "budget_exhausted")).toBe(true);
    expect(receipt.issues.some(issue => issue.code === "budget_exhausted")).toBe(true);
    expect(receipt.rendered_char_count).toBeLessThanOrEqual(115);
  });
});
