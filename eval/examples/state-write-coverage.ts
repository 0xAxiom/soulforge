import { scoreStateWriteCoverage } from "../score/index.js";

const soul = {
  name: "research-pipeline",
  version: "1.0.0",
  soul_version: "research-pipeline@1.0.0",
  refuses: [],
  path: "souls/examples/research-pipeline.md",
  content: `---
name: research-pipeline
state_schema:
  research_findings: string[]
  draft: string
  fact_check_report: "{ passed: boolean; issues: string[] }"
---
# Research Pipeline`
};

const trace = [
  { type: "state_write", state_key: "research_findings", content: ["Haystack declares typed state."] },
  { type: "checkpoint_write", writes: [{ key: "draft", value: "State schema belongs in the soul." }] },
  { type: "state_write", state_key: "fact_check_report", content: { passed: true, issues: [] } }
];

const report = scoreStateWriteCoverage(soul, trace);

console.log(JSON.stringify({
  passed: report.passed,
  score: report.score,
  required_keys: report.required_keys,
  written_keys: report.written_keys,
  missing_keys: report.missing_keys,
  unknown_keys: report.unknown_keys
}, null, 2));
