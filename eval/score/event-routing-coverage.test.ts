import { describe, expect, it } from "vitest";
import { scoreEventRoutingCoverage } from "./event-routing-coverage.js";

describe("scoreEventRoutingCoverage", () => {
  it("passes when declared events have schemas and handlers", () => {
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
    ], { terminalEventTypes: ["DocumentUploaded", "DocumentSummarized"] });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.handled_event_types).toEqual(["DocumentExtracted", "DocumentUploaded"]);
    expect(report.covered_event_types).toEqual(["DocumentExtracted", "DocumentSummarized", "DocumentUploaded"]);
  });

  it("fails closed for emitted events with no handler or terminal marker", () => {
    const report = scoreEventRoutingCoverage([
      { type: "event_schema", event_type: "DocumentExtracted" },
      { type: "soul_contract", soul: "extractor", input_event_types: ["DocumentUploaded"], output_event_types: ["DocumentExtracted"] },
      { type: "event_emit", soul: "extractor", event_type: "DocumentExtracted" }
    ], { terminalEventTypes: ["DocumentUploaded"] });

    expect(report.passed).toBe(false);
    expect(report.unhandled_event_types).toEqual(["DocumentExtracted"]);
    expect(report.issues.map((issue) => issue.code)).toContain("unhandled_event");
  });

  it("flags duplicate handlers and undeclared emissions", () => {
    const report = scoreEventRoutingCoverage([
      { type: "event_schema", event_type: "DocumentExtracted" },
      { type: "soul_contract", soul: "alpha", input_event_types: ["DocumentExtracted"], output_event_types: ["DocumentSummarized"] },
      { type: "soul_contract", soul: "beta", input_event_types: ["DocumentExtracted"], output_event_types: [] },
      { type: "event_emit", soul: "alpha", event_type: "DocumentFailed", terminal: true }
    ], { terminalEventTypes: ["DocumentFailed"], requireSchemas: false });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("duplicate_handler");
    expect(report.issues.map((issue) => issue.code)).toContain("undeclared_emission");
  });

  it("supports JSONL traces and schema evidence objects", () => {
    const trace = [
      JSON.stringify({ type: "schema_registered", schema: { event_type: "ToolSelected" } }),
      JSON.stringify({ type: "soul_contract", soul_name: "router", output_event_types: ["ToolSelected"] }),
      JSON.stringify({ type: "soul_contract", soul_name: "executor", input_event_types: ["ToolSelected"], output_event_types: ["ToolFinished"] }),
      JSON.stringify({ type: "event_emit", soul_name: "router", emitted_event_type: "ToolSelected" }),
      "not-json"
    ].join("\n");

    const report = scoreEventRoutingCoverage(trace, { terminalEventTypes: ["ToolFinished"], minScore: 0.5, requireSchemas: true });

    expect(report.score).toBeLessThan(1);
    expect(report.issues[0]?.code).toBe("malformed_jsonl");
    expect(report.schema_event_types).toEqual(["ToolSelected"]);
  });
});
