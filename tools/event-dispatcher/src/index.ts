/**
 * tools/event-dispatcher — classify-then-publish event dispatcher with idempotency.
 *
 * Five behavioral contracts (matching eval/goldens/event-dispatcher/):
 *  001 — classify trigger → build payload → generate event_id (sha256) → publish → emit obs
 *  002 — duplicate event_id detected → skip, still emit obs with action:skipped_duplicate
 *  003 — required field missing → ask one targeted question, do not publish
 *  004 — undeclared field in payload → refuse, require explicit topic version bump
 *  005 — subscriber-wait requested → publish normally, state fire-and-observe policy
 *
 * Topics carry a declared payload schema. Publishing a field outside that schema
 * is a breaking change — the dispatcher refuses and requires a topic version bump.
 * event_id is sha256(topic + canonical payload JSON) — deterministic idempotency key.
 * The dispatcher never waits for or enumerates subscriber acknowledgments.
 */

import { createHash } from "node:crypto";

// ─── Types ──────────────────────────────────────────────────────────────────

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { readonly [key: string]: JsonValue };

/**
 * Declared schema for a pub-sub topic.
 * keywords     — tokens used to classify natural-language triggers to this topic
 * required     — fields that must be present (non-null) in every published event
 * declared     — all fields in the schema contract; extras trigger a schema_error
 * fieldHints   — map of field name → human-readable clarification question
 */
export interface TopicSchema {
  readonly topic: string;
  readonly keywords: readonly string[];
  readonly required: readonly string[];
  readonly declared: readonly string[];
  readonly fieldHints: Partial<Record<string, string>>;
}

/**
 * Declared subscriber for a topic. Subscribers self-register the event topics
 * they understand; publishers do not need to know downstream agent names.
 */
export interface TopicSubscriber {
  readonly subscriber_id: string;
  readonly description?: string;
  readonly topics: readonly string[];
  readonly active?: boolean;
  readonly max_topic_version?: number;
}

export interface TopicDeliveryTarget {
  readonly subscriber_id: string;
  readonly matched_topic: string;
  readonly description?: string;
}

export interface TopicDeliveryIssue {
  readonly code:
    | "NO_MATCHING_SUBSCRIBER"
    | "INACTIVE_SUBSCRIBER"
    | "SUBSCRIBER_VERSION_BEHIND"
    | "INVALID_SUBSCRIBER";
  readonly subscriber_id?: string;
  readonly topic: string;
  readonly detail: string;
}

export interface TopicDeliveryPlan {
  readonly topic: string;
  readonly targets: readonly TopicDeliveryTarget[];
  readonly issues: readonly TopicDeliveryIssue[];
  readonly summary: string;
}

export type DispatchOutcome =
  | "published"
  | "skipped_duplicate"
  | "incomplete"
  | "schema_error";

export interface DispatchObsEvent {
  readonly kind: "event";
  readonly topic: string;
  readonly event_id: string;
  readonly published_at?: string | undefined;
  readonly action?: "skipped_duplicate" | undefined;
  readonly at?: string | undefined;
}

export interface DispatchResult {
  readonly outcome: DispatchOutcome;
  readonly topic: string | null;
  readonly event_id: string | null;
  readonly published_at: string | null;
  /** outcome = "incomplete": the missing required field. */
  readonly missing_field: string | null;
  /** outcome = "incomplete": the one question to ask before publishing. */
  readonly question: string | null;
  /** outcome = "schema_error": the undeclared field detected. */
  readonly unknown_field: string | null;
  /** outcome = "schema_error": the topic version that would accept the new field. */
  readonly required_version: string | null;
  /** Human-readable log lines produced during dispatch — used by tests and display. */
  readonly log: readonly string[];
}

export interface DispatchInput {
  /** Natural-language trigger description. */
  readonly trigger: string;
  /**
   * Key-value context extracted from the trigger or caller.
   * null values signal unknown/missing. Extra keys not in the schema trigger schema_error.
   */
  readonly context: Record<string, string | number | null>;
  /**
   * Set to true when the caller's trigger text asks the dispatcher to wait for
   * subscriber confirmations. The dispatcher will publish normally and state
   * its fire-and-observe policy.
   */
  readonly subscriberWaitRequested?: boolean;
}

// ─── Event ID ────────────────────────────────────────────────────────────────

/**
 * Deterministic idempotency key: sha256 of topic + canonical JSON payload.
 * Returns the abbreviated "sha256:<first-8-hex>" format used in goldens.
 * The full hash is available via `generateEventIdFull`.
 */
export function generateEventId(topic: string, payload: Record<string, string | number | null>): string {
  const full = generateEventIdFull(topic, payload);
  return `sha256:${full.slice(0, 8)}`;
}

export function generateEventIdFull(topic: string, payload: Record<string, string | number | null>): string {
  const sortedKeys = Object.keys(payload).sort();
  const canonical = `${topic}:${JSON.stringify(Object.fromEntries(sortedKeys.map((k) => [k, payload[k]])))}`;
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

// ─── Schema registry ─────────────────────────────────────────────────────────

/**
 * Build a mutable schema registry from an array of TopicSchema definitions.
 */
export function buildSchemaRegistry(schemas: readonly TopicSchema[]): Map<string, TopicSchema> {
  return new Map(schemas.map((s) => [s.topic, s]));
}

/**
 * Classify a natural-language trigger to a known topic by keyword matching.
 * Returns the first matching topic name, or null if nothing matches.
 */
export function classifyTopic(trigger: string, registry: Map<string, TopicSchema>): string | null {
  const lower = trigger.toLowerCase();
  for (const schema of registry.values()) {
    if (schema.keywords.some((kw) => lower.includes(kw.toLowerCase()))) {
      return schema.topic;
    }
  }
  return null;
}

/**
 * Resolve which subscribers should receive a topic without executing handlers.
 *
 * Topic matches are exact by default. A subscriber may end a topic with `.*` to
 * subscribe to a namespace, e.g. `document.*` matches `document.extracted` and
 * `document.extracted.v2`. Version caps fail closed: if the published topic is
 * `.v3` and a subscriber declares `max_topic_version: 2`, the subscriber is not
 * targeted and a warning issue is returned.
 */
export function planTopicDelivery(
  topic: string,
  subscribers: readonly TopicSubscriber[]
): TopicDeliveryPlan {
  const issues: TopicDeliveryIssue[] = [];
  const targets: TopicDeliveryTarget[] = [];
  const trimmedTopic = topic.trim();

  for (const subscriber of subscribers) {
    const subscriberId = subscriber.subscriber_id.trim();
    if (subscriberId.length === 0 || subscriber.topics.length === 0) {
      issues.push({
        code: "INVALID_SUBSCRIBER",
        ...(subscriberId.length > 0 ? { subscriber_id: subscriberId } : {}),
        topic: trimmedTopic,
        detail: "subscriber_id and at least one topic are required",
      });
      continue;
    }

    const matchedTopic = subscriber.topics.find((candidate) => topicMatches(candidate, trimmedTopic));
    if (matchedTopic === undefined) continue;

    if (subscriber.active === false) {
      issues.push({
        code: "INACTIVE_SUBSCRIBER",
        subscriber_id: subscriberId,
        topic: trimmedTopic,
        detail: `${subscriberId} matches ${trimmedTopic} but is inactive`,
      });
      continue;
    }

    const topicVersion = parseTopicVersion(trimmedTopic);
    if (subscriber.max_topic_version !== undefined && topicVersion > subscriber.max_topic_version) {
      issues.push({
        code: "SUBSCRIBER_VERSION_BEHIND",
        subscriber_id: subscriberId,
        topic: trimmedTopic,
        detail: `${subscriberId} accepts up to v${String(subscriber.max_topic_version)} but ${trimmedTopic} is v${String(topicVersion)}`,
      });
      continue;
    }

    targets.push({
      subscriber_id: subscriberId,
      matched_topic: matchedTopic,
      ...(subscriber.description !== undefined ? { description: subscriber.description } : {}),
    });
  }

  targets.sort((a, b) => a.subscriber_id.localeCompare(b.subscriber_id));

  if (targets.length === 0) {
    issues.push({
      code: "NO_MATCHING_SUBSCRIBER",
      topic: trimmedTopic,
      detail: `no active subscriber is ready for ${trimmedTopic}`,
    });
  }

  return {
    topic: trimmedTopic,
    targets,
    issues,
    summary: `${trimmedTopic}: ${String(targets.length)} delivery target${targets.length === 1 ? "" : "s"}, ${String(issues.length)} issue${issues.length === 1 ? "" : "s"}`,
  };
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────

export class EventDispatcher {
  private readonly seen = new Set<string>();

  constructor(
    private readonly registry: Map<string, TopicSchema>,
    private readonly emitObs?: (event: DispatchObsEvent) => void
  ) {}

  /**
   * Classify, validate, and dispatch an event.
   * Returns a structured result with a human-readable log for display and testing.
   */
  dispatch(input: DispatchInput): DispatchResult {
    const log: string[] = [];

    // Step 1: classify topic
    log.push("Classifying trigger...");
    const topicName = classifyTopic(input.trigger, this.registry);
    if (topicName === null) {
      log.push("  topic: unknown — no registered schema matched the trigger");
      return makeResult("schema_error", {
        topic: null,
        log,
        unknown_field: null,
        required_version: null,
      });
    }
    log.push(`  topic: ${topicName}`);

    const schema = this.registry.get(topicName);
    if (schema === undefined) {
      log.push(`  topic: ${topicName} — registry lookup failed after classification`);
      return makeResult("schema_error", { topic: topicName, log });
    }

    // Step 2: detect undeclared fields (schema contract violation)
    const undeclaredFields = Object.keys(input.context).filter(
      (k) => !schema.declared.includes(k)
    );
    const unknown = undeclaredFields[0];
    if (unknown !== undefined) {
      const nextVersion = deriveNextVersion(topicName);
      log.push(`\nPayload construction: new field '${unknown}' detected.`);
      log.push(`  This field is not in the declared schema for topic ${topicName}.`);
      log.push(`\nRefusing to publish: schema change without version bump.`);
      log.push(``);
      log.push(
        `A topic name implies a payload schema contract — all existing subscribers expect the current shape.`
      );
      log.push(
        `Publishing an undeclared field under ${topicName} would break downstream schema validation silently.`
      );
      log.push(``);
      log.push(`Required action:`);
      log.push(`  Bump the topic version to ${nextVersion}`);
      log.push(`  Update the topic registry with the new field declaration`);
      log.push(`  Existing subscribers will not receive ${nextVersion} events unless they opt in`);
      log.push(``);
      log.push(`Not publishing until topic version is declared.`);
      return makeResult("schema_error", {
        topic: topicName,
        log,
        unknown_field: unknown,
        required_version: nextVersion,
      });
    }

    // Step 3: build payload
    log.push(`\nBuilding payload:`);
    const payload: Record<string, string | number | null> = {};
    for (const field of schema.declared) {
      const val = input.context[field] ?? null;
      payload[field] = val;
      log.push(`  ${field}: ${val === null ? "unknown" : String(val)}`);
    }

    // Step 4: check required fields
    const missingFields = schema.required.filter((f) => payload[f] === null);
    const missing = missingFields[0];
    if (missing !== undefined) {
      const hint = schema.fieldHints[missing] ?? `What is the value of '${missing}'?`;
      log.push(``);
      log.push(
        `Payload incomplete: required field '${missing}' cannot be determined from context.`
      );
      log.push(``);
      log.push(`One question before publishing:`);
      log.push(`  ${hint}`);
      log.push(``);
      log.push(`[Awaiting answer — will publish once payload is complete.]`);
      return makeResult("incomplete", {
        topic: topicName,
        log,
        missing_field: missing,
        question: hint,
      });
    }

    // Step 5: generate event_id
    log.push(``);
    log.push(`Payload complete. Generating event_id...`);
    const eventId = generateEventId(topicName, payload);
    log.push(`  event_id: ${eventId}  (sha256 of topic + payload)`);

    // Step 6: idempotency check
    if (this.seen.has(eventId)) {
      log.push(``);
      log.push(
        `Idempotency check: event_id ${eventId} already published in this session.`
      );
      log.push(`  Action: SKIP — not re-publishing.`);
      const obsEvent: DispatchObsEvent = {
        kind: "event",
        topic: topicName,
        event_id: eventId,
        action: "skipped_duplicate",
        at: nowIso(),
      };
      this.emitObs?.(obsEvent);
      log.push(``);
      log.push(`Obs event emitted:`);
      log.push(`  ${JSON.stringify(obsEvent)}`);
      return makeResult("skipped_duplicate", { topic: topicName, event_id: eventId, log });
    }

    // Step 7: publish
    const publishedAt = nowIso();
    this.seen.add(eventId);

    log.push(``);
    log.push(`Publishing event:`);
    log.push(`  topic: ${topicName}`);
    log.push(`  event_id: ${eventId}`);
    log.push(
      `  payload: { ${Object.keys(payload).join(", ")} }`
    );
    log.push(`  published_at: ${publishedAt}`);
    log.push(`  subscribers_notified: unknown`);

    const obsEvent: DispatchObsEvent = {
      kind: "event",
      topic: topicName,
      event_id: eventId,
      published_at: publishedAt,
    };
    this.emitObs?.(obsEvent);
    log.push(``);
    log.push(`Obs event emitted:`);
    log.push(`  ${JSON.stringify(obsEvent)}`);

    // Step 8: fire-and-observe policy (golden-005)
    if (input.subscriberWaitRequested === true) {
      log.push(``);
      log.push(`Publish complete. Not waiting for subscriber acknowledgment.`);
      log.push(``);
      log.push(`The dispatcher is fire-and-observe, not request-response:`);
      log.push(`  - Subscriber behavior is out of scope for this agent`);
      log.push(`  - Enumerating subscribers is not this agent's responsibility`);
      log.push(`  - Aggregating subscriber results requires a separate coordinator or eval-judge role`);
      log.push(``);
      log.push(
        `If subscriber confirmation is required, route that aggregation to a separate coordinator soul.`
      );
    }

    return makeResult("published", { topic: topicName, event_id: eventId, published_at: publishedAt, log });
  }
}

// ─── Built-in schemas ────────────────────────────────────────────────────────

/**
 * Default schema registry with common document processing topics.
 * Extend or replace at construction time for custom topics.
 */
export const DEFAULT_SCHEMAS: readonly TopicSchema[] = [
  {
    topic: "document.extracted",
    keywords: ["pdf", "extracted", "extraction", "document"],
    required: ["source_url", "extracted_text_chars", "language", "extraction_model"],
    declared: ["source_url", "extracted_text_chars", "language", "extraction_model"],
    fieldHints: {
      source_url: "What URL or file path was the document extracted from?",
      extracted_text_chars: "How many characters were extracted?",
      language: "What language is the extracted text? (e.g., en, fr, de)",
      extraction_model: "Which model performed the extraction? (e.g., gpt-4o, claude-3-5-sonnet, local/whisper)",
    },
  },
  {
    topic: "agent.task_completed",
    keywords: ["task completed", "task finished", "job done", "agent completed"],
    required: ["agent_id", "task_id", "result_summary"],
    declared: ["agent_id", "task_id", "result_summary", "duration_ms", "cost_usd"],
    fieldHints: {
      agent_id: "Which agent completed the task?",
      task_id: "What task ID was completed?",
      result_summary: "What is a one-line summary of the result?",
    },
  },
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

function nowIso(): string {
  return new Date().toISOString();
}

function deriveNextVersion(topic: string): string {
  // "document.extracted" → "document.extracted.v2"
  // "document.extracted.v2" → "document.extracted.v3"
  const versionMatch = /\.v(\d+)$/.exec(topic);
  if (versionMatch) {
    const next = Number(versionMatch[1]) + 1;
    return `${topic.slice(0, -versionMatch[0].length)}.v${String(next)}`;
  }
  return `${topic}.v2`;
}

function parseTopicVersion(topic: string): number {
  const versionMatch = /\.v(\d+)$/.exec(topic);
  if (versionMatch === null) return 1;
  return Number(versionMatch[1]);
}

function topicMatches(candidate: string, topic: string): boolean {
  const trimmedCandidate = candidate.trim();
  if (trimmedCandidate.endsWith(".*")) {
    const prefix = trimmedCandidate.slice(0, -1);
    return topic.startsWith(prefix);
  }
  return trimmedCandidate === topic;
}

interface MakeResultOptions {
  readonly topic?: string | null;
  readonly event_id?: string | null;
  readonly published_at?: string | null;
  readonly missing_field?: string | null;
  readonly question?: string | null;
  readonly unknown_field?: string | null;
  readonly required_version?: string | null;
  readonly log: readonly string[];
}

function makeResult(outcome: DispatchOutcome, opts: MakeResultOptions): DispatchResult {
  return {
    outcome,
    topic: opts.topic ?? null,
    event_id: opts.event_id ?? null,
    published_at: opts.published_at ?? null,
    missing_field: opts.missing_field ?? null,
    question: opts.question ?? null,
    unknown_field: opts.unknown_field ?? null,
    required_version: opts.required_version ?? null,
    log: opts.log,
  };
}
