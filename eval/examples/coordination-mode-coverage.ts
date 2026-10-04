import { scoreCoordinationModeCoverage } from "../score/coordination-mode-coverage.js";

const report = scoreCoordinationModeCoverage([
  {
    trace_id: "trace-multi-agent-doc",
    type: "coordination_mode_declared",
    mode: "broadcast",
    participants: ["extractor", "summarizer", "notifier"]
  },
  {
    trace_id: "trace-multi-agent-doc",
    type: "publish",
    coordination_mode: "broadcast",
    topic: "document.extracted",
    targets: ["summarizer", "notifier"]
  }
], {
  expectedModes: [{ mode: "broadcast", minEvents: 1 }]
});

console.log(JSON.stringify(report, null, 2));
