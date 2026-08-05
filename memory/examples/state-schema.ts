import { parseSoulStateSchema, validateSoulStateSnapshot, validateStateWritePatch } from "../src/state-schema.js";

const soul = `---
name: deterministic-research-agent
version: 0.1.0
state_schema:
  research_findings: string[]
  draft: string
  fact_check_report?: "{ passed: boolean, issues: string[] }"
  retry_count: number
---
# Deterministic Research Agent
`;

const state = {
  research_findings: [
    "x402 endpoints must verify payment before executing paid tools.",
    "Every economic action should persist a receipt."
  ],
  draft: "Verify payment, execute once, persist the receipt, then emit telemetry.",
  fact_check_report: { passed: true, issues: [] },
  retry_count: 0
};

const report = validateSoulStateSnapshot(soul, state, { allowUnknownKeys: false });
const schema = parseSoulStateSchema(soul);
const patchReport = schema
  ? validateStateWritePatch(
      schema,
      {
        set: {
          draft: "Typed state patches should be checked before SessionStore.writeState().",
          retry_count: 1
        },
        deleteKeys: ["fact_check_report"]
      },
      { allowUnknownKeys: false }
    )
  : null;

console.log(JSON.stringify({ snapshot: report, patch: patchReport }, null, 2));
