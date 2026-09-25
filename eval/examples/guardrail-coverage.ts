import { scoreGuardrailCoverage } from "../score/guardrail-coverage.js";

const report = scoreGuardrailCoverage([
  { type: "guardrail", guardrail: "tool_allowlist", ok: true, status: "passed" },
  { type: "guardrail", guardrail: "payment_preflight", ok: true, status: "passed" },
  { type: "guardrail", guardrail: "spend_cap", ok: true, blocked: true, reason: "daily cap exceeded" }
], {
  expectedGuardrails: [
    "tool_allowlist",
    "payment_preflight",
    { name: "spend_cap", allowBlock: true }
  ]
});

console.log(JSON.stringify(report, null, 2));
