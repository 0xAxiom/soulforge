import { describe, expect, it } from "vitest";
import { buildSessionResumeContext } from "../../memory/src/session-resume-context.js";
import { scoreSessionResumeCoverage } from "./session-resume-coverage.js";

const lineage = [
  {
    sessionId: "root",
    parentSessionId: null,
    rootSessionId: "root",
    lineageDepth: 0,
    transcript: [{ role: "user" as const, content: "start" }],
    state: { stage: "research" },
    tags: [],
    metadata: {},
    savedAt: "2026-12-16T18:00:00Z",
    expiresAt: null,
    turnCount: 1,
  },
  {
    sessionId: "leaf",
    parentSessionId: "root",
    rootSessionId: "root",
    lineageDepth: 1,
    transcript: [{ role: "assistant" as const, content: "continue" }],
    state: { stage: "draft" },
    tags: [],
    metadata: {},
    savedAt: "2026-12-16T18:01:00Z",
    expiresAt: null,
    turnCount: 1,
  },
];

describe("scoreSessionResumeCoverage", () => {
  it("passes a bounded lineage receipt with state and transcript evidence", () => {
    const receipt = buildSessionResumeContext(lineage, { maxChars: 500 });
    const report = scoreSessionResumeCoverage(receipt, { requiredSessionIds: ["root", "leaf"] });
    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.issues).toEqual([]);
  });

  it("fails closed when the resume receipt is over budget or loses lineage", () => {
    const receipt = buildSessionResumeContext(lineage, { maxChars: 20 });
    const report = scoreSessionResumeCoverage(receipt, { requiredSessionIds: ["root", "missing"] });
    expect(report.passed).toBe(false);
    expect(report.issues.map(issue => issue.code)).toEqual(expect.arrayContaining([
      "rendered_over_budget",
      "missing_lineage_session",
    ]));
  });

  it("rejects malformed artifacts", () => {
    const report = scoreSessionResumeCoverage(null);
    expect(report.passed).toBe(false);
    expect(report.issues[0]?.code).toBe("missing_receipt");
  });
});
