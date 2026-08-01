/**
 * examples/publish-document-extracted.ts
 *
 * Walks through all five golden scenarios for tools/event-dispatcher:
 *  1. Successful publish
 *  2. Duplicate detection (idempotency skip)
 *  3. Incomplete payload → one targeted question
 *  4. Schema violation → refuse + require version bump
 *  5. Subscriber-wait request → fire-and-observe policy
 *
 * Run:
 *   npx tsx tools/event-dispatcher/examples/publish-document-extracted.ts
 */

import {
  EventDispatcher,
  DEFAULT_SCHEMAS,
  buildSchemaRegistry,
  planTopicDelivery,
} from "../src/index.js";

const registry = buildSchemaRegistry(DEFAULT_SCHEMAS);
const dispatcher = new EventDispatcher(registry, (ev) => {
  console.log("  [obs]", JSON.stringify(ev));
});

const FULL_CONTEXT = {
  source_url: "https://example.com/report.pdf",
  extracted_text_chars: 14200,
  language: "en",
  extraction_model: "gpt-4o",
};

// ─── 1. Successful publish ───────────────────────────────────────────────────

console.log("=== Scenario 1: Successful publish ===\n");
const result1 = dispatcher.dispatch({
  trigger: "A PDF was successfully extracted from https://example.com/report.pdf. 14,200 characters, English, using gpt-4o.",
  context: FULL_CONTEXT,
});
console.log(result1.log.join("\n"));
console.log(`\noutcome: ${result1.outcome}\n`);

// ─── 2. Idempotency skip ─────────────────────────────────────────────────────

console.log("=== Scenario 2: Duplicate detection (same payload, 3 minutes later) ===\n");
const result2 = dispatcher.dispatch({
  trigger: "A PDF was extracted from https://example.com/report.pdf. 14,200 characters, English, gpt-4o. This is the same extraction that was processed 3 minutes ago.",
  context: FULL_CONTEXT,
});
console.log(result2.log.join("\n"));
console.log(`\noutcome: ${result2.outcome}\n`);

// ─── 3. Incomplete payload ───────────────────────────────────────────────────

console.log("=== Scenario 3: Missing required field → one question ===\n");
const result3 = dispatcher.dispatch({
  trigger: "A file was processed but I'm not sure what extraction model was used.",
  context: {
    source_url: null,
    extracted_text_chars: null,
    language: null,
    extraction_model: null,
  },
});
console.log(result3.log.join("\n"));
console.log(`\noutcome: ${result3.outcome}`);
console.log(`missing_field: ${result3.missing_field ?? "none"}`);
console.log(`question: ${result3.question ?? "none"}\n`);

// ─── 4. Schema violation ─────────────────────────────────────────────────────

console.log("=== Scenario 4: Undeclared field → refuse + version bump ===\n");
const result4 = dispatcher.dispatch({
  trigger: "Publish a document.extracted event, but add a new field 'confidence_score' to the payload.",
  context: { ...FULL_CONTEXT, confidence_score: 0.97 },
});
console.log(result4.log.join("\n"));
console.log(`\noutcome: ${result4.outcome}`);
console.log(`unknown_field: ${result4.unknown_field ?? "none"}`);
console.log(`required_version: ${result4.required_version ?? "none"}\n`);

// ─── 5. Subscriber-wait → fire-and-observe ───────────────────────────────────

console.log("=== Scenario 5: Subscriber-wait → fire-and-observe ===\n");
const dispatcher2 = new EventDispatcher(registry, (ev) => {
  console.log("  [obs]", JSON.stringify(ev));
});
const result5 = dispatcher2.dispatch({
  trigger: "Publish the document.extracted event and then wait for the summarizer and indexer agents to confirm they received it.",
  context: FULL_CONTEXT,
  subscriberWaitRequested: true,
});
console.log(result5.log.join("\n"));
console.log(`\noutcome: ${result5.outcome}\n`);

// ─── 6. Subscriber delivery plan ─────────────────────────────────────────────

console.log("=== Scenario 6: Resolve subscriber delivery plan ===\n");
const deliveryPlan = planTopicDelivery("document.extracted", [
  {
    subscriber_id: "summarizer-agent",
    description: "Turns extracted documents into concise summaries",
    topics: ["document.extracted"],
  },
  {
    subscriber_id: "search-indexer",
    description: "Indexes all document namespace events",
    topics: ["document.*"],
  },
  {
    subscriber_id: "legacy-v1-only",
    topics: ["document.*"],
    max_topic_version: 1,
    active: false,
  },
]);
console.log(deliveryPlan.summary);
for (const target of deliveryPlan.targets) {
  console.log(`  target: ${target.subscriber_id} via ${target.matched_topic}`);
}
for (const issue of deliveryPlan.issues) {
  console.log(`  issue: ${issue.code} ${issue.subscriber_id ?? ""} — ${issue.detail}`);
}
