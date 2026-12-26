import { describe, expect, it } from "vitest";
import {
  buildRoutingGraph,
  validateRoutingGraph,
  validateWorkflowBoundaries,
  type SoulEventDeclaration,
} from "./index.js";

describe("validateWorkflowBoundaries", () => {
  it("accepts exactly one StartEvent handler and StopEvent producer", () => {
    const declarations: SoulEventDeclaration[] = [
      { soul_name: "ingest", input_event_types: ["StartEvent"], output_event_types: ["DocumentReady"] },
      { soul_name: "finish", input_event_types: ["DocumentReady"], output_event_types: ["StopEvent"] },
    ];

    const result = validateWorkflowBoundaries(declarations);

    expect(result.enabled).toBe(true);
    expect(result.valid).toBe(true);
    expect(result.start_handlers).toEqual(["ingest"]);
    expect(result.stop_producers).toEqual(["finish"]);
  });

  it("preserves legacy pipelines that declare neither boundary", () => {
    const result = validateWorkflowBoundaries([
      { soul_name: "legacy", input_event_types: [], output_event_types: [] },
    ]);

    expect(result).toMatchObject({ enabled: false, valid: true, errors: [] });
  });

  it("rejects produced StartEvent and consumed StopEvent", () => {
    const result = validateWorkflowBoundaries([
      { soul_name: "a", input_event_types: ["StartEvent"], output_event_types: ["StartEvent", "StopEvent"] },
      { soul_name: "b", input_event_types: ["StopEvent"], output_event_types: [] },
    ]);

    expect(result.valid).toBe(false);
    expect(result.errors.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["START_EVENT_PRODUCER", "STOP_EVENT_CONSUMER"])
    );
  });

  it("requires both sides once boundary mode is enabled", () => {
    const result = validateWorkflowBoundaries([
      { soul_name: "producer", input_event_types: [], output_event_types: ["StopEvent"] },
    ]);

    expect(result.valid).toBe(false);
    expect(result.errors.map((issue) => issue.code)).toContain("MISSING_START_HANDLER");
  });
});

describe("validateRoutingGraph identity", () => {
  it("rejects duplicate soul names before graph nodes can be overwritten", () => {
    const declarations: SoulEventDeclaration[] = [
      { soul_name: "worker", input_event_types: [], output_event_types: ["Ready"] },
      { soul_name: "worker", input_event_types: ["Ready"], output_event_types: [] },
    ];

    const result = validateRoutingGraph(buildRoutingGraph(declarations), declarations);

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "DUPLICATE_SOUL_NAME", soul: "worker" }),
      ])
    );
  });
});
