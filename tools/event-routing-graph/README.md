# tools/event-routing-graph

Build and validate a typed routing graph from soul `input_event_types` / `output_event_types` frontmatter declarations.

Implements the **Type-Declared Event Contracts** pattern from `docs/ARCHITECTURE.md` (§ "Type-Declared Event Contracts"), inspired by LlamaIndex Workflows' automatic routing graph discovery from step type signatures (`research/2026-05-27-llamaindex-workflows.md`).

## Why

Multi-soul pipelines need a routing layer. There are two approaches:

- **Name-dispatch:** an orchestrator has a fixed table `event_type → soul_name`. Simple, but requires manual updates whenever the pipeline changes.
- **Type-declared:** each soul declares its `input_event_types` and `output_event_types` in frontmatter. An orchestrator (or coding agent) discovers the routing graph by reading those declarations.

This module implements the type-declared approach. It scans soul declarations, builds the graph, validates structural correctness, and returns an execution order via topological sort. New souls can be added to a pipeline without editing a central routing config — the graph is rebuilt from frontmatter on each discovery pass.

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

// 5. Orchestrate: for each emitted event, look up the handler
const nextSoul = graph.handlers["DocumentExtracted"]; // "summarizer-soul"
```

## Validation errors

| Code | Meaning |
| --- | --- |
| `DUPLICATE_HANDLER` | Two souls claim the same `input_event_type` |
| `SELF_LOOP` | A soul both emits and consumes the same event type |
| `NO_ENTRY_SOUL` | No soul has unambiguous entry (all have inbound edges) |
| `NO_TERMINAL_SOUL` | No soul is terminal (likely a cycle) |

## Validation warnings

| Code | Meaning |
| --- | --- |
| `UNROUTED_EVENT` | An event type is emitted but no soul consumes it (undeclared terminal) |
| `ISOLATED_SOUL` | A soul has neither inputs nor outputs — unreachable dead code |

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
