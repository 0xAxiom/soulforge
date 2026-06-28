/**
 * Demo: event-routing-graph
 *
 * Simulates a 3-soul document processing pipeline:
 *   extractor-soul  → DocumentExtracted → summarizer-soul
 *   summarizer-soul → DocumentSummarized → publisher-soul
 *   summarizer-soul → SummaryFailed      → (unrouted — terminal error event)
 *   publisher-soul  → (terminal, no output)
 */

import {
  buildRoutingGraph,
  validateEventSchemaRegistry,
  validateRoutingGraph,
  topologicalSort,
  type EventSchemaRegistry,
  type SoulEventDeclaration,
} from "../src/index.js";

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

const eventRegistry: EventSchemaRegistry = {
  DocumentExtracted: {
    description: "Raw document text extracted from a source.",
    schema: { type: "object", required: ["document_id", "text"] },
  },
  DocumentSummarized: {
    description: "Summary ready for publication.",
    schema: { type: "object", required: ["summary"] },
  },
  ExtractionFailed: {
    description: "Terminal extraction failure.",
    terminal: true,
    schema: { type: "object", required: ["reason"] },
  },
  SummaryFailed: {
    description: "Terminal summarization failure.",
    terminal: true,
    schema: { type: "object", required: ["reason"] },
  },
};

console.log("Building routing graph...\n");
const graph = buildRoutingGraph(declarations);

console.log("Handlers (event_type → soul):");
for (const [evtType, soul] of Object.entries(graph.handlers)) {
  console.log(`  ${evtType} → ${soul}`);
}

console.log("\nEdges (from_soul --via_event--> to_soul):");
for (const edge of graph.edges) {
  console.log(`  ${edge.from_soul} --[${edge.via_event}]--> ${edge.to_soul}`);
}

console.log(`\nEntry souls:    ${graph.entry_souls.join(", ")}`);
console.log(`Terminal souls: ${graph.terminal_souls.join(", ")}`);
console.log(`Unrouted events: ${graph.unrouted_event_types.join(", ") || "(none)"}`);

console.log("\n--- Validation ---");
const validation = validateRoutingGraph(graph, declarations);
console.log(`Valid: ${validation.valid}`);
console.log(`Souls: ${validation.soul_count}, Edges: ${validation.edge_count}`);
if (validation.errors.length > 0) {
  for (const e of validation.errors) console.log(`  ERROR [${e.code}]: ${e.message}`);
}
if (validation.warnings.length > 0) {
  for (const w of validation.warnings) console.log(`  WARN  [${w.code}]: ${w.message}`);
}

console.log("\n--- Event schema registry ---");
const registryValidation = validateEventSchemaRegistry(eventRegistry, declarations, graph);
console.log(`Registry valid: ${registryValidation.valid}`);
console.log(`Declared events: ${registryValidation.declared_event_count}`);
console.log(`Terminal events: ${registryValidation.terminal_event_types.join(", ") || "(none)"}`);
if (registryValidation.errors.length > 0) {
  for (const e of registryValidation.errors) console.log(`  ERROR [${e.code}]: ${e.message}`);
}
if (registryValidation.warnings.length > 0) {
  for (const w of registryValidation.warnings) console.log(`  WARN  [${w.code}]: ${w.message}`);
}

console.log("\n--- Topological sort ---");
const sort = topologicalSort(graph, declarations);
if (sort.sorted) {
  console.log(`Execution order: ${sort.order.join(" → ")}`);
} else {
  console.log(`Cycle detected. Members: ${sort.cycle_members.join(", ")}`);
}
