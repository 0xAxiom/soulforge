import { scoreHandoffContextFilter } from "../score/handoff-context-filter.js";

const trace = [
  { type: "planning", content: "Classify the request and pick one specialist." },
  {
    type: "handoff",
    specialist: "contract_reviewer",
    briefing: {
      reason: "The request asks for contract-clause review outside the router's scope.",
      context_summary: "User needs risk notes on a payment clause. Preserve the no-legal-advice boundary.",
      required_output: "bullet list of review questions",
    },
  },
];

const report = scoreHandoffContextFilter(trace, { maxBriefingChars: 800 });
console.log(JSON.stringify(report, null, 2));
