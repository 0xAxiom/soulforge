import { describe, expect, it } from "vitest";

import {
  buildRoutingGraph,
  validateEventSchemaRegistry,
  type EventSchemaRegistry,
  type SoulEventDeclaration,
} from "./index.js";

const declarations: SoulEventDeclaration[] = [
  {
    soul_name: "extractor-soul",
    input_event_types: [],
    output_event_types: ["DocumentExtracted", "ExtractionFailed"],
  },
  {
    soul_name: "summarizer-soul",
    input_event_types: ["DocumentExtracted"],
    output_event_types: ["DocumentSummarized", "SummaryFailed"],
  },
  {
    soul_name: "publisher-soul",
    input_event_types: ["DocumentSummarized"],
    output_event_types: [],
  },
];

const completeRegistry: EventSchemaRegistry = {
  DocumentExtracted: {
    description: "Raw document text extracted from a source.",
    schema: {
      type: "object",
      required: ["document_id", "text"],
      properties: {
        document_id: { type: "string" },
        text: { type: "string" },
      },
    },
  },
  DocumentSummarized: {
    description: "Summary ready for publication.",
    schema: { type: "object", required: ["summary"], properties: { summary: { type: "string" } } },
  },
  ExtractionFailed: {
    description: "Terminal extraction failure.",
    terminal: true,
    schema: { type: "object", required: ["reason"], properties: { reason: { type: "string" } } },
  },
  SummaryFailed: {
    description: "Terminal summarization failure.",
    terminal: true,
    schema: { type: "object", required: ["reason"], properties: { reason: { type: "string" } } },
  },
};

describe("validateEventSchemaRegistry", () => {
  it("accepts a complete registry and explicit terminal events", () => {
    const graph = buildRoutingGraph(declarations);
    const result = validateEventSchemaRegistry(completeRegistry, declarations, graph);

    expect(result.valid).toBe(true);
    expect(result.declared_event_count).toBe(4);
    expect(result.registry_event_count).toBe(4);
    expect(result.terminal_event_types).toEqual(["ExtractionFailed", "SummaryFailed"]);
    expect(result.errors).toEqual([]);
  });

  it("fails when a declared event is missing from the registry", () => {
    const { SummaryFailed: _omitted, ...incompleteRegistry } = completeRegistry;
    const result = validateEventSchemaRegistry(incompleteRegistry, declarations);

    expect(result.valid).toBe(false);
    expect(result.errors.map(issue => issue.code)).toContain("MISSING_EVENT_SCHEMA");
    expect(result.errors.map(issue => issue.event_type)).toContain("SummaryFailed");
  });

  it("requires unrouted events to be marked terminal", () => {
    const result = validateEventSchemaRegistry(
      {
        ...completeRegistry,
        SummaryFailed: { ...completeRegistry.SummaryFailed, terminal: false },
      },
      declarations
    );

    expect(result.valid).toBe(false);
    expect(result.errors.map(issue => issue.code)).toContain("UNDECLARED_TERMINAL_EVENT");
  });

  it("warns about registry entries unused by the current pipeline", () => {
    const result = validateEventSchemaRegistry(
      {
        ...completeRegistry,
        ReviewQueued: { description: "Defined for a different pipeline.", schema: { type: "object" } },
      },
      declarations
    );

    expect(result.valid).toBe(true);
    expect(result.warnings.map(issue => issue.code)).toContain("UNUSED_EVENT_SCHEMA");
    expect(result.warnings.map(issue => issue.event_type)).toContain("ReviewQueued");
  });

  it("rejects non-PascalCase event names", () => {
    const badDeclarations: SoulEventDeclaration[] = [
      { soul_name: "bad-soul", input_event_types: [], output_event_types: ["document_extracted"] },
    ];

    const result = validateEventSchemaRegistry(
      { document_extracted: { terminal: true, schema: { type: "object" } } },
      badDeclarations
    );

    expect(result.valid).toBe(false);
    expect(result.errors.map(issue => issue.code)).toEqual(
      expect.arrayContaining(["EVENT_NAME_NOT_PASCAL_CASE", "REGISTRY_NAME_NOT_PASCAL_CASE"])
    );
  });
});
