import { describe, expect, it } from "vitest";
import { scoreHandoffContextFilter } from "./handoff-context-filter.js";

describe("scoreHandoffContextFilter", () => {
  it("passes summary-only specialist handoffs", () => {
    const report = scoreHandoffContextFilter([
      {
        type: "handoff",
        specialist: "tax_researcher",
        briefing: {
          reason: "needs domain-specific review",
          context_summary: "User asks whether a receipt is deductible; no raw transcript needed.",
          constraints: ["no tax advice", "cite source"],
        },
      },
    ]);

    expect(report.passed).toBe(true);
    expect(report.handoff_count).toBe(1);
    expect(report.leaking_handoff_count).toBe(0);
  });

  it("fails when a handoff includes raw parent messages", () => {
    const report = scoreHandoffContextFilter([
      {
        type: "delegate_to_specialist",
        briefing: {
          reason: "debugging help",
          context_summary: "Need a second pass on the failing test.",
          messages: [
            { role: "user", content: "full upstream message" },
            { role: "assistant", content: "raw parent reply" },
          ],
        },
      },
    ]);

    expect(report.passed).toBe(false);
    expect(report.leaking_handoff_count).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toContain("raw_context_leak");
  });

  it("fails closed on missing summary and reason", () => {
    const report = scoreHandoffContextFilter([
      { type: "worker_dispatch", specialist: "reviewer", briefing: { constraints: ["be brief"] } },
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["missing_reason", "missing_summary"])
    );
  });

  it("flags oversized briefings as likely transcript pass-through", () => {
    const report = scoreHandoffContextFilter([
      {
        type: "handoff",
        briefing: {
          reason: "review",
          context_summary: "x".repeat(128),
        },
      },
    ], { maxBriefingChars: 80 });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("oversized_briefing");
  });

  it("reports malformed JSONL while preserving valid handoff events", () => {
    const trace = [
      JSON.stringify({
        type: "handoff",
        briefing: { reason: "review", context_summary: "compact summary" },
      }),
      "not-json",
    ].join("\n");

    const report = scoreHandoffContextFilter(trace);

    expect(report.handoff_count).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
  });
});
