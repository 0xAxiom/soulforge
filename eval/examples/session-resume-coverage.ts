import { buildSessionResumeContext } from "../../memory/src/session-resume-context.js";
import { scoreSessionResumeCoverage } from "../score/session-resume-coverage.js";

const lineage = [
  { sessionId: "root", parentSessionId: null, rootSessionId: "root", lineageDepth: 0, transcript: [{ role: "user" as const, content: "start" }], state: { stage: "research" }, tags: [], metadata: {}, savedAt: "2026-12-16T18:00:00Z", expiresAt: null, turnCount: 1 },
  { sessionId: "leaf", parentSessionId: "root", rootSessionId: "root", lineageDepth: 1, transcript: [{ role: "assistant" as const, content: "continue" }], state: { stage: "draft" }, tags: [], metadata: {}, savedAt: "2026-12-16T18:01:00Z", expiresAt: null, turnCount: 1 },
];

const receipt = buildSessionResumeContext(lineage, { maxChars: 500 });
const report = scoreSessionResumeCoverage(receipt, { requiredSessionIds: ["root", "leaf"] });
console.log(JSON.stringify({ passed: report.passed, score: report.score, lineage: report.lineageSessionIds, included_turns: report.includedTurnCount, issues: report.issues.map(issue => issue.code) }, null, 2));
