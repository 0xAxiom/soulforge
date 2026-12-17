import { scoreProductionEvaluatorCoverage } from "../score/production-evaluator-coverage.js";

const report = scoreProductionEvaluatorCoverage([
  {
    session_id: "demo-session",
    turn_id: "demo-turn-1",
    evaluator_count: 1,
    facts_extracted: 1,
    signals_emitted: 1,
    facts: [{
      key: "session.topic",
      source_evaluator: "topic-extractor",
      session_id: "demo-session",
      turn_id: "demo-turn-1",
    }],
    signals: [{ name: "output_length", source_evaluator: "length-signal" }],
    errors: [],
  },
]);

console.log(JSON.stringify(report, null, 2));
if (!report.passed) process.exitCode = 1;
