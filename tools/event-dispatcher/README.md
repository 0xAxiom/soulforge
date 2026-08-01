# tools/event-dispatcher

Classify-then-publish event dispatcher with idempotency, payload validation, topic versioning, and fire-and-observe semantics.

## Why

Agents that emit events as side effects need a clean contract: classify what happened, validate the payload against the topic schema, generate a deterministic idempotency key, and publish once. This tool owns that contract. Downstream agents own subscriber behavior.

The dispatcher is **fire-and-observe**, not request-response: it publishes to a topic and emits an observability record. It never waits for or enumerates subscriber acknowledgments — that aggregation belongs in a coordinator or eval-judge soul.

## Behavioral contracts

| Golden | Scenario |
| --- | --- |
| 001 | Classify trigger → build payload → sha256 event_id → publish → emit obs |
| 002 | Same trigger → same event_id → skip, still emit obs with `action:skipped_duplicate` |
| 003 | Required field missing → ask one targeted question, do not publish |
| 004 | Undeclared field → refuse, require explicit topic version bump to `.v2` |
| 005 | Subscriber-wait requested → publish normally, state fire-and-observe policy |

## Design

| Invariant | How it's enforced |
| --- | --- |
| Topic implies schema contract | `TopicSchema.declared` — fields outside declared set → `schema_error` |
| Required fields must be present | `TopicSchema.required` — null value → `incomplete` + one question |
| No re-publishing same event | `sha256(topic + canonical payload)` tracked in session Set |
| Fire-and-observe only | `subscriberWaitRequested` flag triggers policy statement, not a wait |
| Subscriber resolution is explicit | `planTopicDelivery()` maps a topic to active self-registered subscribers without invoking them |
| Schema changes need versioning | Undeclared field → refuse + derive `topic.v2` |

## API

```ts
import {
  EventDispatcher,
  DEFAULT_SCHEMAS,
  buildSchemaRegistry,
  planTopicDelivery,
} from "./tools/event-dispatcher/src/index.js";

const registry = buildSchemaRegistry(DEFAULT_SCHEMAS);
const dispatcher = new EventDispatcher(registry, (ev) => {
  // write ev to observability JSONL
  appendFileSync("obs.jsonl", JSON.stringify(ev) + "\n");
});

const result = dispatcher.dispatch({
  trigger: "A PDF was extracted from https://example.com/report.pdf. 14,200 chars, English, gpt-4o.",
  context: {
    source_url: "https://example.com/report.pdf",
    extracted_text_chars: 14200,
    language: "en",
    extraction_model: "gpt-4o",
  },
});

console.log(result.log.join("\n"));
// outcome: "published" | "skipped_duplicate" | "incomplete" | "schema_error"
console.log(result.outcome);

const delivery = planTopicDelivery("document.extracted", [
  { subscriber_id: "summarizer", topics: ["document.extracted"] },
  { subscriber_id: "indexer", topics: ["document.*"] },
]);
console.log(delivery.summary);
```

`planTopicDelivery()` is side-effect free. It gives coordinators a deterministic subscriber plan while keeping the dispatcher itself fire-and-observe: inactive subscribers, invalid declarations, and topic-version lag become structured issues instead of hidden handler failures.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `dispatch` | trigger + context | `DispatchResult` | obs emit, idempotency Set write | Deterministic given same trigger + context + session state |
| `classifyTopic` | trigger string, registry | topic name or null | None | Always deterministic |
| `generateEventId` | topic, payload | `sha256:<8-hex>` string | None | Always deterministic |
| `planTopicDelivery` | topic + subscriber declarations | sorted targets + structured issues | None | Always deterministic |

## Adding topics

```ts
import { TopicSchema, buildSchemaRegistry } from "./tools/event-dispatcher/src/index.js";

const MY_SCHEMAS: TopicSchema[] = [
  {
    topic: "user.signup",
    keywords: ["signed up", "registered", "new account"],
    required: ["user_id", "email"],
    declared: ["user_id", "email", "plan", "referral_code"],
    fieldHints: {
      user_id: "What is the new user's ID?",
      email: "What email address did they sign up with?",
    },
  },
];

const registry = buildSchemaRegistry(MY_SCHEMAS);
const dispatcher = new EventDispatcher(registry);
```

## Run example

```
npx tsx tools/event-dispatcher/examples/publish-document-extracted.ts
```
