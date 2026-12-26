# tools/event-routing-graph

Build and validate a typed routing graph from soul `input_event_types` / `output_event_types` frontmatter declarations.

Implements the **Type-Declared Event Contracts** pattern from `docs/ARCHITECTURE.md` (§ "Type-Declared Event Contracts"), inspired by LlamaIndex Workflows' automatic routing graph discovery from step type signatures (`research/2026-05-27-llamaindex-workflows.md`).

## Why

Multi-soul pipelines need a routing layer. There are two approaches:

- **Name-dispatch:** an orchestrator has a fixed table `event_type → soul_name`. Simple, but requires manual updates whenever the pipeline changes.
- **Type-declared:** each soul declares its `input_event_types` and `output_event_types` in frontmatter. An orchestrator (or coding agent) discovers the routing graph by reading those declarations.

This module implements the type-declared approach. It scans soul declarations, builds the graph, validates structural correctness, and returns an execution order via topological sort. New souls can be added to a pipeline without editing a central routing config — the graph is rebuilt from frontmatter on each discovery pass.

It also validates the shared event schema registry required by `docs/ARCHITECTURE.md`: every declared event type must have a registry entry, every intentionally-unhandled event must be marked `terminal: true`, and event names must stay PascalCase for global scanability. For workflows that opt into explicit boundaries, `validateWorkflowBoundaries()` enforces one `StartEvent` handler, no `StartEvent` producer, one `StopEvent` producer, and no `StopEvent` consumer. Pipelines that declare neither boundary remain valid for backward compatibility.

## Soul frontmatter

```yaml
---
name: summarizer-soul
input_event_types:
  - DocumentExtracted
output_event_types:
  - DocumentSummarized
  - SummaryFailed
---
```

- **`input_event_types`** — event types this soul handles. Empty = entry soul (first to run).
- **`output_event_types`** — event types this soul emits. Empty = terminal soul (last to run).

Event type names must be PascalCase, globally unique within the pipeline.

## API

```typescript
import {
  buildRoutingGraph,
  validateRoutingGraph,
  validateEventSchemaRegistry,
  topologicalSort,
  extractEventDeclaration,
  type SoulEventDeclaration,
  type RoutingGraph,
} from "./tools/event-routing-graph/src/index.js";

// 1. Declare (or parse from frontmatter via extractEventDeclaration)
const declarations: SoulEventDeclaration[] = [
  { soul_name: "extractor-soul", input_event_types: [], output_event_types: ["DocumentExtracted"] },
  { soul_name: "summarizer-soul", input_event_types: ["DocumentExtracted"], output_event_types: ["DocumentSummarized"] },
  { soul_name: "publisher-soul", input_event_types: ["DocumentSummarized"], output_event_types: [] },
];

// 2. Build
const graph = buildRoutingGraph(declarations);

// 3. Validate (before executing anything)
const validation = validateRoutingGraph(graph, declarations);
if (!validation.valid) throw new Error("Routing graph invalid");

// 4. Topological sort → execution order
const sort = topologicalSort(graph, declarations);
// sort.order: ["extractor-soul", "summarizer-soul", "publisher-soul"]

// 5. Validate registry coverage and terminal events
const registry = {
  DocumentExtracted: { schema: { type: "object", required: ["document_id", "text"] } },
  DocumentSummarized: { schema: { type: "object", required: ["summary"] } },
};
const registryValidation = validateEventSchemaRegistry(registry, declarations, graph);
// registryValidation.errors includes UNDECLARED_TERMINAL_EVENT for unrouted events
```

## Event schema registry

`docs/ARCHITECTURE.md` requires event type names to map to schemas in a shared registry. The registry is a plain object keyed by event type:

```typescript
const registry = {
  DocumentExtracted: {
    description: "Raw document text extracted from a source.",
    schema: { type: "object", required: ["document_id", "text"] },
  },
  ExtractionFailed: {
    description: "Intentional terminal failure event.",
    terminal: true,
    schema: { type: "object", required: ["reason"] },
  },
};
```

`validateEventSchemaRegistry(registry, declarations, graph)` checks:

- every `input_event_types` / `output_event_types` value has a registry entry
- every registry key and declared event name is PascalCase
- every emitted-but-unhandled event is explicitly `terminal: true`
- unused registry entries are warnings, not errors, so shared registries can span multiple pipelines

## Validation errors

| Code | Meaning |
| --- | --- |
| `DUPLICATE_SOUL_NAME` | Two declarations use the same `soul_name`, so graph node identity is ambiguous |
| `DUPLICATE_HANDLER` | Two souls claim the same `input_event_type` |
| `SELF_LOOP` | A soul both emits and consumes the same event type |
| `NO_ENTRY_SOUL` | No soul has unambiguous entry (all have inbound edges) |
| `NO_TERMINAL_SOUL` | No soul is terminal (likely a cycle) |
| `MISSING_EVENT_SCHEMA` | A soul declares an event type missing from the shared registry |
| `UNDECLARED_TERMINAL_EVENT` | An emitted event has no handler and is not marked `terminal: true` |
| `EVENT_NAME_NOT_PASCAL_CASE` | A declared event type is not PascalCase |
| `REGISTRY_NAME_NOT_PASCAL_CASE` | A registry event key is not PascalCase |
| `INVALID_SCHEMA_OBJECT` | A registry schema value is not a JSON object |

## Validation warnings

| Code | Meaning |
| --- | --- |
| `UNROUTED_EVENT` | An event type is emitted but no soul consumes it (undeclared terminal) |
| `ISOLATED_SOUL` | A soul has neither inputs nor outputs — unreachable dead code |
| `UNUSED_EVENT_SCHEMA` | Registry contains an event not declared by this pipeline |

## Run demo

```bash
npx tsx tools/event-routing-graph/examples/demo.ts
```

## Run tests

```bash
npm test -- event-routing-graph
```

## Goldens

`eval/goldens/event-routing-graph/` — five behavioral cases covering: valid 3-soul pipeline, duplicate handler detection, cycle detection, unrouted event warning, and isolated soul warning.
