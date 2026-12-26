/**
 * tools/event-routing-graph — build and validate a typed routing graph from soul frontmatter.
 *
 * Implements the Type-Declared Event Contracts pattern from docs/ARCHITECTURE.md
 * § "Type-Declared Event Contracts". Inspired by LlamaIndex Workflows where
 * @step-decorated functions register themselves by type signatures, enabling
 * automatic routing graph discovery (research/2026-05-27-llamaindex-workflows.md).
 *
 * Each soul declares:
 *   input_event_types:  [EventTypeA, EventTypeB]   — types this soul handles
 *   output_event_types: [EventTypeC, EventTypeFailed] — types this soul emits
 *
 * This module scans those declarations, builds a directed graph, and validates:
 *   - No duplicate handlers (two souls claiming the same input_event_type)
 *   - No cycles (topological sort must be possible)
 *   - No orphan event types (every output has a consumer, or is declared terminal)
 *   - Entry souls exist (at least one soul with no input_event_types or with
 *     input types that no other soul emits)
 *
 * No model calls. No external I/O. Deterministic; safe for unit tests and
 * build-time validation.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * A single soul's event type declarations, extracted from frontmatter.
 */
export interface SoulEventDeclaration {
  /** Soul name — must be unique within a pipeline. */
  readonly soul_name: string;
  /** Event types this soul consumes (handles). Empty = entry soul. */
  readonly input_event_types: readonly string[];
  /** Event types this soul emits on success or failure. Empty = terminal soul. */
  readonly output_event_types: readonly string[];
}

/**
 * A single directed edge in the routing graph:
 * from_soul emits via_event, which is consumed by to_soul.
 */
export interface RoutingEdge {
  readonly from_soul: string;
  readonly via_event: string;
  readonly to_soul: string;
}

/**
 * The fully-built routing graph. Immutable after construction.
 */
export interface RoutingGraph {
  /** Map of event_type → soul_name that handles it. */
  readonly handlers: Readonly<Record<string, string>>;
  /** Map of soul_name → output event types it emits. */
  readonly emitters: Readonly<Record<string, readonly string[]>>;
  /** Map of soul_name → input event types it consumes. */
  readonly consumers: Readonly<Record<string, readonly string[]>>;
  /** All directed edges: from_soul --via_event--> to_soul */
  readonly edges: readonly RoutingEdge[];
  /** Souls with no inbound edges (first to execute in a pipeline). */
  readonly entry_souls: readonly string[];
  /** Souls with no outbound edges (last to execute in a pipeline). */
  readonly terminal_souls: readonly string[];
  /** Event types emitted by some soul but consumed by none. */
  readonly unrouted_event_types: readonly string[];
}

/**
 * A validation issue found in the routing graph.
 */
export interface RoutingIssue {
  readonly kind: "error" | "warning";
  readonly code: string;
  readonly message: string;
  readonly soul?: string | undefined;
  readonly event_type?: string | undefined;
}

/**
 * Result of validateRoutingGraph.
 */
export interface RoutingValidationResult {
  readonly valid: boolean;
  readonly soul_count: number;
  readonly edge_count: number;
  readonly issues: readonly RoutingIssue[];
  readonly errors: readonly RoutingIssue[];
  readonly warnings: readonly RoutingIssue[];
}

/**
 * Result of topologicalSort.
 */
export interface TopologicalSortResult {
  readonly sorted: boolean;
  /** Souls in execution order (entry first, terminal last). Only set when sorted=true. */
  readonly order: readonly string[];
  /** Souls involved in a cycle. Only set when sorted=false. */
  readonly cycle_members: readonly string[];
}

/**
 * Machine-readable schema metadata for one event type in a pipeline registry.
 *
 * The schema is intentionally JSON-Schema-shaped without importing a validator;
 * this primitive validates registry coverage and event lifecycle contracts, while
 * endpoint/eval harnesses may pass the schema object to their validator of choice.
 */
export interface EventSchemaDefinition {
  readonly description?: string;
  readonly schema?: Readonly<Record<string, unknown>>;
  /** True when this event may intentionally end a pipeline without a handler. */
  readonly terminal?: boolean;
}

/** Shared event schema registry keyed by PascalCase event type name. */
export type EventSchemaRegistry = Readonly<Record<string, EventSchemaDefinition>>;

export interface EventSchemaRegistryIssue {
  readonly kind: "error" | "warning";
  readonly code: string;
  readonly message: string;
  readonly event_type?: string | undefined;
  readonly soul?: string | undefined;
}

export interface EventSchemaRegistryValidationResult {
  readonly valid: boolean;
  readonly declared_event_count: number;
  readonly registry_event_count: number;
  readonly terminal_event_types: readonly string[];
  readonly issues: readonly EventSchemaRegistryIssue[];
  readonly errors: readonly EventSchemaRegistryIssue[];
  readonly warnings: readonly EventSchemaRegistryIssue[];
}

/** Explicit workflow boundary names. Legacy pipelines may omit both events. */
export interface WorkflowBoundaryOptions {
  readonly start_event_type?: string;
  readonly stop_event_type?: string;
}

export interface WorkflowBoundaryValidationResult {
  readonly enabled: boolean;
  readonly start_event_type: string;
  readonly stop_event_type: string;
  readonly start_handlers: readonly string[];
  readonly stop_producers: readonly string[];
  readonly issues: readonly RoutingIssue[];
  readonly errors: readonly RoutingIssue[];
  readonly valid: boolean;
}

// ─── Build ────────────────────────────────────────────────────────────────────

/**
 * Build a RoutingGraph from a list of soul event declarations.
 *
 * This is the primary entry point. Call validateRoutingGraph and topologicalSort
 * on the result before using the graph to orchestrate execution.
 */
export function buildRoutingGraph(
  declarations: readonly SoulEventDeclaration[]
): RoutingGraph {
  // handlers: event_type -> soul_name
  const handlers: Record<string, string> = {};
  // emitters: soul_name -> output_event_types
  const emitters: Record<string, readonly string[]> = {};
  // consumers: soul_name -> input_event_types
  const consumers: Record<string, readonly string[]> = {};

  for (const decl of declarations) {
    emitters[decl.soul_name] = decl.output_event_types;
    consumers[decl.soul_name] = decl.input_event_types;
    for (const evtType of decl.input_event_types) {
      // Last-write wins for duplicate handler detection — validation catches this
      handlers[evtType] = decl.soul_name;
    }
  }

  // Build edges: for each soul, for each output type, find the consuming soul
  const edges: RoutingEdge[] = [];
  for (const decl of declarations) {
    for (const outEvt of decl.output_event_types) {
      const toSoul = handlers[outEvt];
      if (toSoul !== undefined) {
        edges.push({ from_soul: decl.soul_name, via_event: outEvt, to_soul: toSoul });
      }
    }
  }

  // Entry souls: souls with no input_event_types, or whose inputs are not
  // emitted by any other soul in the graph
  const allEmitted = new Set<string>(declarations.flatMap(d => [...d.output_event_types]));
  const entry_souls = declarations
    .filter(d =>
      d.input_event_types.length === 0 ||
      d.input_event_types.every(t => !allEmitted.has(t))
    )
    .map(d => d.soul_name);

  // Terminal souls: souls that emit nothing, or whose outputs are consumed by nobody
  const allConsumed = new Set<string>(Object.keys(handlers));
  const terminal_souls = declarations
    .filter(d =>
      d.output_event_types.length === 0 ||
      d.output_event_types.every(t => !allConsumed.has(t))
    )
    .map(d => d.soul_name);

  // Unrouted event types: emitted by someone but consumed by nobody
  const unrouted_event_types = declarations
    .flatMap(d => [...d.output_event_types])
    .filter(t => !allConsumed.has(t));

  return {
    handlers,
    emitters,
    consumers,
    edges,
    entry_souls,
    terminal_souls,
    unrouted_event_types,
  };
}

// ─── Validate ─────────────────────────────────────────────────────────────────

/**
 * Validate a routing graph for structural correctness.
 *
 * Does NOT run topological sort (call topologicalSort separately for cycle detection).
 *
 * Errors:
 *   DUPLICATE_SOUL_NAME  — two declarations use the same soul_name
 *   DUPLICATE_HANDLER   — two souls declare the same input_event_type
 *   NO_ENTRY_SOUL       — no soul has unambiguous entry (all have inbound edges)
 *   NO_TERMINAL_SOUL    — no soul is terminal (likely a cycle)
 *   SELF_LOOP           — a soul emits an event it also consumes
 *
 * Warnings:
 *   UNROUTED_EVENT      — a soul emits an event_type with no consuming soul
 *   ISOLATED_SOUL       — a soul has no inputs AND no outputs (unreachable dead code)
 */
export function validateRoutingGraph(
  graph: RoutingGraph,
  declarations: readonly SoulEventDeclaration[]
): RoutingValidationResult {
  const issues: RoutingIssue[] = [];

  // Soul names are graph node identifiers. Duplicate declarations would cause
  // buildRoutingGraph and topologicalSort to overwrite or merge nodes silently.
  const soulNameCounts: Record<string, number> = {};
  for (const decl of declarations) {
    soulNameCounts[decl.soul_name] = (soulNameCounts[decl.soul_name] ?? 0) + 1;
  }
  for (const [soulName, count] of Object.entries(soulNameCounts)) {
    if (count > 1) {
      issues.push({
        kind: "error",
        code: "DUPLICATE_SOUL_NAME",
        message: `Soul name "${soulName}" is declared ${String(count)} times. Each soul name must identify exactly one graph node.`,
        soul: soulName,
      });
    }
  }

  // Check for duplicate handlers: two souls claiming the same input_event_type
  const handlerCounts: Record<string, string[]> = {};
  for (const decl of declarations) {
    for (const evtType of decl.input_event_types) {
      if (!handlerCounts[evtType]) handlerCounts[evtType] = [];
      handlerCounts[evtType].push(decl.soul_name);
    }
  }
  for (const [evtType, souls] of Object.entries(handlerCounts)) {
    if (souls.length > 1) {
      issues.push({
        kind: "error",
        code: "DUPLICATE_HANDLER",
        message: `Event type "${evtType}" is claimed by multiple souls: ${souls.join(", ")}. Each event type must have exactly one handler.`,
        event_type: evtType,
      });
    }
  }

  // Check for self-loops: a soul emitting an event it also consumes
  for (const decl of declarations) {
    const inputSet = new Set(decl.input_event_types);
    for (const outEvt of decl.output_event_types) {
      if (inputSet.has(outEvt)) {
        issues.push({
          kind: "error",
          code: "SELF_LOOP",
          message: `Soul "${decl.soul_name}" both consumes and emits event type "${outEvt}". Self-loops are not allowed.`,
          soul: decl.soul_name,
          event_type: outEvt,
        });
      }
    }
  }

  // Check entry souls
  if (graph.entry_souls.length === 0) {
    issues.push({
      kind: "error",
      code: "NO_ENTRY_SOUL",
      message: "No entry soul found. At least one soul must have no inbound event types (or declare input_event_types not emitted by any peer).",
    });
  }

  // Check terminal souls
  if (graph.terminal_souls.length === 0) {
    issues.push({
      kind: "error",
      code: "NO_TERMINAL_SOUL",
      message: "No terminal soul found. At least one soul must have no unresolved output event types. This may indicate a cycle.",
    });
  }

  // Warn: unrouted event types
  for (const evtType of graph.unrouted_event_types) {
    // Find which soul emits it
    const emittingSoul = declarations.find(d => d.output_event_types.includes(evtType))?.soul_name;
    issues.push({
      kind: "warning",
      code: "UNROUTED_EVENT",
      message: `Event type "${evtType}" is emitted${emittingSoul ? ` by "${emittingSoul}"` : ""} but no soul consumes it. Declare it as a terminal event or add a handler.`,
      event_type: evtType,
      soul: emittingSoul,
    });
  }

  // Warn: isolated souls (no inputs, no outputs)
  for (const decl of declarations) {
    if (decl.input_event_types.length === 0 && decl.output_event_types.length === 0) {
      issues.push({
        kind: "warning",
        code: "ISOLATED_SOUL",
        message: `Soul "${decl.soul_name}" has no input_event_types and no output_event_types. It is unreachable and produces no events.`,
        soul: decl.soul_name,
      });
    }
  }

  const errors = issues.filter(i => i.kind === "error");
  const warnings = issues.filter(i => i.kind === "warning");

  return {
    valid: errors.length === 0,
    soul_count: declarations.length,
    edge_count: graph.edges.length,
    issues,
    errors,
    warnings,
  };
}

// ─── Topological Sort ─────────────────────────────────────────────────────────

/**
 * Topologically sort the souls in the routing graph.
 *
 * Returns sorted=true with an ordered list (entry souls first, terminal souls last)
 * when no cycles exist. Returns sorted=false with cycle_members when a cycle is
 * detected (Kahn's algorithm: souls with no in-degree remaining after removing
 * processed souls).
 */
export function topologicalSort(
  graph: RoutingGraph,
  declarations: readonly SoulEventDeclaration[]
): TopologicalSortResult {
  const soulNames = declarations.map(d => d.soul_name);

  // Build adjacency list: soul -> set of souls it feeds into
  const adj: Record<string, Set<string>> = {};
  const inDegree: Record<string, number> = {};
  for (const name of soulNames) {
    adj[name] = new Set();
    inDegree[name] = 0;
  }
  for (const edge of graph.edges) {
    const fromSet = adj[edge.from_soul] ?? new Set<string>();
    if (!adj[edge.from_soul]) adj[edge.from_soul] = fromSet;
    if (!fromSet.has(edge.to_soul)) {
      fromSet.add(edge.to_soul);
      inDegree[edge.to_soul] = (inDegree[edge.to_soul] ?? 0) + 1;
    }
  }

  // Kahn's algorithm
  const queue: string[] = soulNames.filter(n => (inDegree[n] ?? 0) === 0);
  const order: string[] = [];

  while (queue.length > 0) {
    // Process in stable alphabetical order for deterministic output
    queue.sort();
    const node = queue.shift()!;
    order.push(node);
    const neighbors = adj[node] ?? new Set<string>();
    for (const neighbor of [...neighbors].sort()) {
      inDegree[neighbor] = (inDegree[neighbor] ?? 1) - 1;
      if (inDegree[neighbor] === 0) {
        queue.push(neighbor);
      }
    }
  }

  if (order.length !== soulNames.length) {
    // Cycle detected — find members
    const processed = new Set(order);
    const cycle_members = soulNames.filter(n => !processed.has(n));
    return { sorted: false, order: [], cycle_members };
  }

  return { sorted: true, order, cycle_members: [] };
}

// ─── Event Schema Registry ────────────────────────────────────────────────────

const PASCAL_CASE_EVENT = /^[A-Z][A-Za-z0-9]*$/;

/**
 * Validate a shared event schema registry against the event types declared by souls.
 *
 * This implements the ARCHITECTURE.md convention that event type names map to a
 * schema in a shared registry. It does not validate payload instances; it checks
 * that the pipeline contract is complete before a runner starts.
 */
export function validateEventSchemaRegistry(
  registry: EventSchemaRegistry,
  declarations: readonly SoulEventDeclaration[],
  graph: RoutingGraph = buildRoutingGraph(declarations)
): EventSchemaRegistryValidationResult {
  const issues: EventSchemaRegistryIssue[] = [];
  const declaredBySoul = new Map<string, Set<string>>();

  for (const decl of declarations) {
    for (const eventType of [...decl.input_event_types, ...decl.output_event_types]) {
      const souls = declaredBySoul.get(eventType) ?? new Set<string>();
      souls.add(decl.soul_name);
      declaredBySoul.set(eventType, souls);
    }
  }

  for (const [eventType, souls] of declaredBySoul.entries()) {
    if (!PASCAL_CASE_EVENT.test(eventType)) {
      issues.push({
        kind: "error",
        code: "EVENT_NAME_NOT_PASCAL_CASE",
        message: `Event type "${eventType}" must be PascalCase to remain globally scannable.`,
        event_type: eventType,
        soul: [...souls].sort().join(", "),
      });
    }

    if (registry[eventType] === undefined) {
      issues.push({
        kind: "error",
        code: "MISSING_EVENT_SCHEMA",
        message: `Event type "${eventType}" is declared by ${[...souls].sort().join(", ")} but missing from the shared event schema registry.`,
        event_type: eventType,
        soul: [...souls].sort().join(", "),
      });
    }
  }

  for (const [eventType, definition] of Object.entries(registry)) {
    if (!PASCAL_CASE_EVENT.test(eventType)) {
      issues.push({
        kind: "error",
        code: "REGISTRY_NAME_NOT_PASCAL_CASE",
        message: `Registry event type "${eventType}" must be PascalCase.`,
        event_type: eventType,
      });
    }

    if (!declaredBySoul.has(eventType)) {
      issues.push({
        kind: "warning",
        code: "UNUSED_EVENT_SCHEMA",
        message: `Registry event type "${eventType}" is not declared by any soul in this pipeline.`,
        event_type: eventType,
      });
    }

    if (definition.schema !== undefined && !isJsonSchemaLikeObject(definition.schema)) {
      issues.push({
        kind: "error",
        code: "INVALID_SCHEMA_OBJECT",
        message: `Registry event type "${eventType}" has a schema value that is not a JSON object.`,
        event_type: eventType,
      });
    }
  }

  for (const eventType of graph.unrouted_event_types) {
    if (registry[eventType]?.terminal !== true) {
      const emittingSoul = declarations.find(d => d.output_event_types.includes(eventType))?.soul_name;
      issues.push({
        kind: "error",
        code: "UNDECLARED_TERMINAL_EVENT",
        message: `Event type "${eventType}" is emitted but has no handler. Mark it terminal in the registry or add a consuming soul.`,
        event_type: eventType,
        soul: emittingSoul,
      });
    }
  }

  const errors = issues.filter(i => i.kind === "error");
  const warnings = issues.filter(i => i.kind === "warning");
  const terminal_event_types = Object.entries(registry)
    .filter(([, definition]) => definition.terminal === true)
    .map(([eventType]) => eventType)
    .sort();

  return {
    valid: errors.length === 0,
    declared_event_count: declaredBySoul.size,
    registry_event_count: Object.keys(registry).length,
    terminal_event_types,
    issues,
    errors,
    warnings,
  };
}

/**
 * Validate explicit workflow boundaries without changing legacy empty-boundary
 * pipelines. Once either boundary event is declared, the contract is strict:
 * exactly one soul consumes StartEvent, no soul emits it, exactly one soul emits
 * StopEvent, and no soul consumes it.
 */
export function validateWorkflowBoundaries(
  declarations: readonly SoulEventDeclaration[],
  options: WorkflowBoundaryOptions = {}
): WorkflowBoundaryValidationResult {
  const start_event_type = options.start_event_type ?? "StartEvent";
  const stop_event_type = options.stop_event_type ?? "StopEvent";
  const start_handlers = declarations.filter((d) => d.input_event_types.includes(start_event_type)).map((d) => d.soul_name);
  const start_producers = declarations.filter((d) => d.output_event_types.includes(start_event_type)).map((d) => d.soul_name);
  const stop_producers = declarations.filter((d) => d.output_event_types.includes(stop_event_type)).map((d) => d.soul_name);
  const stop_consumers = declarations.filter((d) => d.input_event_types.includes(stop_event_type)).map((d) => d.soul_name);
  const enabled = start_handlers.length + start_producers.length + stop_producers.length + stop_consumers.length > 0;
  const issues: RoutingIssue[] = [];

  if (!enabled) {
    return { enabled: false, start_event_type, stop_event_type, start_handlers, stop_producers, issues, errors: [], valid: true };
  }
  if (start_handlers.length !== 1) {
    issues.push({ kind: "error", code: start_handlers.length === 0 ? "MISSING_START_HANDLER" : "DUPLICATE_START_HANDLER", message: `${start_event_type} must have exactly one handler; found ${String(start_handlers.length)}.`, event_type: start_event_type });
  }
  for (const soul of start_producers) {
    issues.push({ kind: "error", code: "START_EVENT_PRODUCER", message: `${start_event_type} must not be produced by soul "${soul}".`, soul, event_type: start_event_type });
  }
  if (stop_producers.length !== 1) {
    issues.push({ kind: "error", code: stop_producers.length === 0 ? "MISSING_STOP_PRODUCER" : "DUPLICATE_STOP_PRODUCER", message: `${stop_event_type} must have exactly one producer; found ${String(stop_producers.length)}.`, event_type: stop_event_type });
  }
  for (const soul of stop_consumers) {
    issues.push({ kind: "error", code: "STOP_EVENT_CONSUMER", message: `${stop_event_type} must not be consumed by soul "${soul}".`, soul, event_type: stop_event_type });
  }
  return { enabled: true, start_event_type, stop_event_type, start_handlers, stop_producers, issues, errors: issues, valid: issues.length === 0 };
}

function isJsonSchemaLikeObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ─── Parse frontmatter ────────────────────────────────────────────────────────

/**
 * Extract a SoulEventDeclaration from a soul's parsed frontmatter object.
 * The soul_name defaults to the `name` field if present.
 *
 * Accepts the raw frontmatter data object (e.g. from gray-matter's `.data`).
 * Returns null if the frontmatter has no event type declarations.
 */
export function extractEventDeclaration(
  frontmatter: Record<string, unknown>,
  fallbackName?: string
): SoulEventDeclaration | null {
  const soul_name =
    (typeof frontmatter["name"] === "string" ? frontmatter["name"] : undefined) ??
    fallbackName;

  if (!soul_name) return null;

  const input_event_types = toStringArray(frontmatter["input_event_types"]);
  const output_event_types = toStringArray(frontmatter["output_event_types"]);

  // Only return a declaration if at least one event type is declared
  if (input_event_types.length === 0 && output_event_types.length === 0) {
    return null;
  }

  return { soul_name, input_event_types, output_event_types };
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string");
}
