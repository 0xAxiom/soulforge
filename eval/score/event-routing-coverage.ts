export type EventRoutingTraceEvent =
  | string
  | {
      readonly type?: string;
      readonly event?: string;
      readonly name?: string;
      readonly soul?: unknown;
      readonly soul_name?: unknown;
      readonly input_event_types?: unknown;
      readonly output_event_types?: unknown;
      readonly event_type?: unknown;
      readonly emitted_event_type?: unknown;
      readonly handled_event_type?: unknown;
      readonly handler?: unknown;
      readonly terminal?: unknown;
      readonly schema?: unknown;
      readonly [key: string]: unknown;
    };

export type EventRoutingCoverageIssueCode =
  | "malformed_jsonl"
  | "no_event_contracts"
  | "duplicate_handler"
  | "missing_schema"
  | "unhandled_event"
  | "undeclared_emission"
  | "handler_without_declaration";

export interface EventRoutingCoverageIssue {
  readonly code: EventRoutingCoverageIssueCode;
  readonly event_index?: number;
  readonly line?: number;
  readonly event_type?: string;
  readonly soul?: string;
  readonly detail: string;
}

export interface EventRoutingCoverageOptions {
  /** Event types allowed to terminate without a handler, e.g. DocumentFailed. */
  readonly terminalEventTypes?: readonly string[];
  /** Event types whose registry/schema coverage must be present. Defaults to all declared/emitted events. */
  readonly requiredEventTypes?: readonly string[];
  /** Require every non-terminal event type to have schema evidence. Defaults true. */
  readonly requireSchemas?: boolean;
  /** Minimum score required to pass. Defaults to 1. */
  readonly minScore?: number;
}

export interface EventRoutingCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly min_score: number;
  readonly declared_event_types: readonly string[];
  readonly handled_event_types: readonly string[];
  readonly emitted_event_types: readonly string[];
  readonly terminal_event_types: readonly string[];
  readonly schema_event_types: readonly string[];
  readonly covered_event_types: readonly string[];
  readonly unhandled_event_types: readonly string[];
  readonly issues: readonly EventRoutingCoverageIssue[];
}

interface SoulContract {
  readonly soul: string;
  readonly input: readonly string[];
  readonly output: readonly string[];
  readonly index: number;
}

const DEFAULT_MIN_SCORE = 1;

export function scoreEventRoutingCoverage(
  trace: string | readonly EventRoutingTraceEvent[],
  options: EventRoutingCoverageOptions = {}
): EventRoutingCoverageReport {
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  const requireSchemas = options.requireSchemas ?? true;
  const { events, parseIssues } = parseTrace(trace);
  const issues: EventRoutingCoverageIssue[] = [...parseIssues];
  const contracts = events.flatMap((event, index) => extractSoulContract(event, index));
  const terminalEventTypes = normalizeNames([...asStringList(options.terminalEventTypes), ...extractTerminalEvents(events)]);
  const terminalSet = new Set(terminalEventTypes);
  const schemaEventTypes = normalizeNames(events.flatMap(extractSchemaEvents));
  const schemaSet = new Set(schemaEventTypes);
  const emittedObservations = events.flatMap((event, index) => extractEmittedEvents(event).map((eventType) => ({ eventType, index })));
  const handledObservations = contracts.flatMap((contract) => contract.input.map((eventType) => ({ eventType, soul: contract.soul, index: contract.index })));
  const declaredEventTypes = normalizeNames(contracts.flatMap((contract) => [...contract.input, ...contract.output]));
  const emittedEventTypes = normalizeNames(emittedObservations.map((item) => item.eventType));
  const handledEventTypes = normalizeNames(handledObservations.map((item) => item.eventType));
  const handlerCounts = countBy(handledObservations.map((item) => item.eventType));

  if (contracts.length === 0) {
    issues.push({ code: "no_event_contracts", detail: "Trace did not contain any soul event-routing contract declarations." });
  }

  for (const [eventType, count] of handlerCounts.entries()) {
    if (count > 1) {
      issues.push({ code: "duplicate_handler", event_type: eventType, detail: `Event type has ${String(count)} handlers; type-declared routing expects one handler.` });
    }
  }

  const outputBySoul = new Map<string, Set<string>>();
  for (const contract of contracts) outputBySoul.set(contract.soul, new Set(contract.output));

  for (const { eventType, index } of emittedObservations) {
    const emitter = extractEmitter(events[index]);
    if (emitter !== undefined) {
      const declaredOutputs = outputBySoul.get(emitter);
      if (declaredOutputs !== undefined && !declaredOutputs.has(eventType)) {
        issues.push({
          code: "undeclared_emission",
          event_index: index,
          event_type: eventType,
          soul: emitter,
          detail: `Soul ${emitter} emitted ${eventType} without declaring it in output_event_types.`
        });
      }
    }
  }

  const requiredEventTypes = normalizeNames(options.requiredEventTypes ?? [...declaredEventTypes, ...emittedEventTypes]);
  const handledSet = new Set(handledEventTypes);
  const declaredSet = new Set(declaredEventTypes);
  const emittedSet = new Set(emittedEventTypes);

  const unhandledEventTypes = requiredEventTypes.filter((eventType) => {
    if (terminalSet.has(eventType)) return false;
    // Source events are allowed to start a graph without an emitter, but once emitted they need a handler.
    return !handledSet.has(eventType) && (emittedSet.has(eventType) || declaredSet.has(eventType));
  });

  for (const eventType of unhandledEventTypes) {
    issues.push({ code: "unhandled_event", event_type: eventType, detail: `Event type lacks a handler and is not terminal: ${eventType}` });
  }

  for (const eventType of handledEventTypes) {
    if (!declaredSet.has(eventType)) {
      const observation = handledObservations.find((item) => item.eventType === eventType);
      issues.push({
        code: "handler_without_declaration",
        event_type: eventType,
        ...(observation === undefined ? {} : { event_index: observation.index, soul: observation.soul }),
        detail: `Handler input event type is not present in the declared routing graph: ${eventType}`
      });
    }
  }

  if (requireSchemas) {
    for (const eventType of requiredEventTypes) {
      if (!terminalSet.has(eventType) && !schemaSet.has(eventType)) {
        issues.push({ code: "missing_schema", event_type: eventType, detail: `Event type lacks schema evidence: ${eventType}` });
      }
    }
  }

  const coveredEventTypes = requiredEventTypes.filter((eventType) => {
    const hasRoute = terminalSet.has(eventType) || handledSet.has(eventType) || (!emittedSet.has(eventType) && declaredSet.has(eventType));
    const hasSchema = !requireSchemas || terminalSet.has(eventType) || schemaSet.has(eventType);
    return hasRoute && hasSchema;
  });
  const coverage = requiredEventTypes.length === 0 ? 0 : coveredEventTypes.length / requiredEventTypes.length;
  const penalty = parseIssues.length * 0.25 + issues.filter((issue) => issue.code !== "malformed_jsonl").length * 0.15;
  const score = round(Math.max(0, coverage - penalty));

  return {
    passed: score >= minScore && issues.length === 0,
    score,
    min_score: minScore,
    declared_event_types: declaredEventTypes,
    handled_event_types: handledEventTypes,
    emitted_event_types: emittedEventTypes,
    terminal_event_types: terminalEventTypes,
    schema_event_types: schemaEventTypes,
    covered_event_types: coveredEventTypes,
    unhandled_event_types: unhandledEventTypes,
    issues
  };
}

function parseTrace(trace: string | readonly EventRoutingTraceEvent[]): {
  readonly events: readonly EventRoutingTraceEvent[];
  readonly parseIssues: readonly EventRoutingCoverageIssue[];
} {
  if (typeof trace !== "string") return { events: trace, parseIssues: [] };
  const events: EventRoutingTraceEvent[] = [];
  const parseIssues: EventRoutingCoverageIssue[] = [];
  trace.split(/\r?\n/u).forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    try {
      events.push(JSON.parse(trimmed) as EventRoutingTraceEvent);
    } catch {
      parseIssues.push({ code: "malformed_jsonl", line: index + 1, detail: "Line is not valid JSON and was ignored." });
    }
  });
  return { events, parseIssues };
}

function extractSoulContract(event: EventRoutingTraceEvent, index: number): readonly SoulContract[] {
  if (typeof event === "string") return [];
  const input = normalizeNames(asStringList(event.input_event_types));
  const output = normalizeNames(asStringList(event.output_event_types));
  if (input.length === 0 && output.length === 0) return [];
  return [{ soul: extractSoulName(event) ?? `soul:${String(index)}`, input, output, index }];
}

function extractEmittedEvents(event: EventRoutingTraceEvent): readonly string[] {
  if (typeof event === "string") return [];
  const kind = lowerKind(event);
  const direct = [event.emitted_event_type, event.event_type].flatMap(asStringList);
  if (/emit|publish|dispatch|output/u.test(kind)) return normalizeNames(direct);
  return normalizeNames(asStringList(event.emitted_event_type));
}

function extractSchemaEvents(event: EventRoutingTraceEvent): readonly string[] {
  if (typeof event === "string") return [];
  const direct = [event.schema, event.event_type].flatMap(asSchemaNameList);
  const kind = lowerKind(event);
  if (/schema|registry/u.test(kind)) return normalizeNames(direct);
  return normalizeNames(asSchemaNameList(event.schema));
}

function extractTerminalEvents(events: readonly EventRoutingTraceEvent[]): readonly string[] {
  return events.flatMap((event) => {
    if (typeof event === "string" || event.terminal !== true) return [];
    return [event.event_type, event.emitted_event_type, event.handled_event_type].flatMap(asStringList);
  });
}

function extractEmitter(event: EventRoutingTraceEvent | undefined): string | undefined {
  if (event === undefined || typeof event === "string") return undefined;
  return extractSoulName(event);
}

function extractSoulName(event: EventRoutingTraceEvent): string | undefined {
  if (typeof event === "string") return undefined;
  for (const value of [event.soul, event.soul_name, event.handler]) {
    const values = asStringList(value);
    if (values[0] !== undefined) return values[0];
  }
  return undefined;
}

function lowerKind(event: EventRoutingTraceEvent): string {
  if (typeof event === "string") return "";
  return [event.type, event.event, event.name].flatMap(asStringList).join(":").toLowerCase();
}

function asStringList(value: unknown): readonly string[] {
  if (typeof value === "string" && value.trim().length > 0) return [value.trim()];
  if (Array.isArray(value)) return value.flatMap(asStringList);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return [record["name"], record["event_type"], record["type"]].flatMap(asStringList);
  }
  return [];
}

function asSchemaNameList(value: unknown): readonly string[] {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return [record["event_type"], record["name"], record["type"]].flatMap(asStringList);
  }
  return asStringList(value);
}

function normalizeNames(names: readonly string[]): readonly string[] {
  return [...new Set(names.map((name) => name.trim()).filter((name) => name.length > 0))].sort();
}

function countBy(items: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  return counts;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
