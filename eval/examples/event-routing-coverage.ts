import { scoreEventRoutingCoverage } from "../score/event-routing-coverage.js";

const report = scoreEventRoutingCoverage([
  { type: "event_schema", event_type: "DocumentExtracted" },
  { type: "event_schema", event_type: "DocumentSummarized" },
  {
    type: "soul_contract",
    soul: "extractor",
    input_event_types: ["DocumentUploaded"],
    output_event_types: ["DocumentExtracted"]
  },
  {
    type: "soul_contract",
    soul: "summarizer",
    input_event_types: ["DocumentExtracted"],
    output_event_types: ["DocumentSummarized"]
  },
  { type: "event_emit", soul: "extractor", event_type: "DocumentExtracted" },
  { type: "event_emit", soul: "summarizer", event_type: "DocumentSummarized", terminal: true }
], {
  terminalEventTypes: ["DocumentUploaded", "DocumentSummarized"]
});

console.log(JSON.stringify(report, null, 2));
