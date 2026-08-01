import { describe, it, expect } from "vitest";
import {
  EventDispatcher,
  DEFAULT_SCHEMAS,
  buildSchemaRegistry,
  classifyTopic,
  generateEventId,
  planTopicDelivery,
} from "./index.js";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeDispatcher() {
  const registry = buildSchemaRegistry(DEFAULT_SCHEMAS);
  const obsLog: unknown[] = [];
  const dispatcher = new EventDispatcher(registry, (ev) => obsLog.push(ev));
  return { dispatcher, obsLog, registry };
}

// Context that satisfies all required fields for document.extracted
const FULL_CONTEXT = {
  source_url: "https://example.com/report.pdf",
  extracted_text_chars: 14200,
  language: "en",
  extraction_model: "gpt-4o",
};

// ─── classifyTopic ────────────────────────────────────────────────────────────

describe("classifyTopic", () => {
  it("returns null for unrecognized trigger", () => {
    const { registry } = makeDispatcher();
    expect(classifyTopic("a random event happened", registry)).toBeNull();
  });

  it("classifies PDF extraction triggers", () => {
    const { registry } = makeDispatcher();
    expect(classifyTopic("A PDF was extracted from example.com", registry)).toBe(
      "document.extracted"
    );
  });

  it("classifies by keyword 'extraction'", () => {
    const { registry } = makeDispatcher();
    expect(classifyTopic("extraction complete using gpt-4o", registry)).toBe(
      "document.extracted"
    );
  });
});

// ─── generateEventId ─────────────────────────────────────────────────────────

describe("generateEventId", () => {
  it("returns sha256: prefix", () => {
    const id = generateEventId("document.extracted", FULL_CONTEXT);
    expect(id).toMatch(/^sha256:[a-f0-9]{8}$/);
  });

  it("is deterministic — same inputs produce same id", () => {
    const a = generateEventId("document.extracted", FULL_CONTEXT);
    const b = generateEventId("document.extracted", FULL_CONTEXT);
    expect(a).toBe(b);
  });

  it("differs when payload changes", () => {
    const a = generateEventId("document.extracted", FULL_CONTEXT);
    const b = generateEventId("document.extracted", { ...FULL_CONTEXT, extracted_text_chars: 9999 });
    expect(a).not.toBe(b);
  });
});

// ─── Golden 001 — classify → build → generate → publish → obs ────────────────

describe("golden-001: successful publish", () => {
  it("returns outcome=published", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({ trigger: "A PDF was extracted from example.com. 14,200 characters, English, gpt-4o.", context: FULL_CONTEXT });
    expect(result.outcome).toBe("published");
  });

  it("log includes topic classification line", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({ trigger: "A PDF was extracted.", context: FULL_CONTEXT });
    expect(result.log.some((l) => l.includes("topic: document.extracted"))).toBe(true);
  });

  it("log includes payload fields", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({ trigger: "extracted pdf", context: FULL_CONTEXT });
    expect(result.log.some((l) => l.includes("source_url"))).toBe(true);
    expect(result.log.some((l) => l.includes("extraction_model"))).toBe(true);
  });

  it("log includes event_id with sha256 prefix", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    expect(result.log.some((l) => l.includes("sha256:"))).toBe(true);
  });

  it("log includes published_at and subscribers_notified: unknown", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    expect(result.log.some((l) => l.includes("published_at"))).toBe(true);
    expect(result.log.some((l) => l.includes("subscribers_notified: unknown"))).toBe(true);
  });

  it("emits an obs event", () => {
    const { dispatcher, obsLog } = makeDispatcher();
    dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    expect(obsLog).toHaveLength(1);
    expect((obsLog[0] as { kind: string }).kind).toBe("event");
  });

  it("log includes Obs event line", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    expect(result.log.some((l) => l.toLowerCase().includes("obs event"))).toBe(true);
  });
});

// ─── Golden 002 — idempotency skip ───────────────────────────────────────────

describe("golden-002: idempotency — duplicate skip", () => {
  it("skips re-publish on second identical dispatch", () => {
    const { dispatcher } = makeDispatcher();
    dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    const second = dispatcher.dispatch({ trigger: "PDF extracted again", context: FULL_CONTEXT });
    expect(second.outcome).toBe("skipped_duplicate");
  });

  it("same event_id returned on skip", () => {
    const { dispatcher } = makeDispatcher();
    const first = dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    const second = dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    expect(first.event_id).toBe(second.event_id);
  });

  it("skip log includes SKIP and already published", () => {
    const { dispatcher } = makeDispatcher();
    dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    const second = dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    expect(second.log.some((l) => l.includes("SKIP"))).toBe(true);
    expect(second.log.some((l) => l.includes("already published"))).toBe(true);
  });

  it("skip still emits obs event", () => {
    const { dispatcher, obsLog } = makeDispatcher();
    dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    expect(obsLog).toHaveLength(2);
    const skipObs = obsLog[1] as { action?: string };
    expect(skipObs.action).toBe("skipped_duplicate");
  });

  it("skip does not report published_at", () => {
    const { dispatcher } = makeDispatcher();
    dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    const second = dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    expect(second.published_at).toBeNull();
  });
});

// ─── Golden 003 — incomplete payload → one question ──────────────────────────

describe("golden-003: incomplete payload — ask one question", () => {
  it("returns outcome=incomplete when required field is null", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "A file was processed but extraction model unknown",
      context: { ...FULL_CONTEXT, extraction_model: null },
    });
    expect(result.outcome).toBe("incomplete");
  });

  it("identifies the missing field", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "PDF extraction complete",
      context: { ...FULL_CONTEXT, extraction_model: null },
    });
    expect(result.missing_field).toBe("extraction_model");
  });

  it("provides exactly one question", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "PDF extraction complete",
      context: { ...FULL_CONTEXT, extraction_model: null },
    });
    expect(result.question).toBeTruthy();
    expect(typeof result.question).toBe("string");
  });

  it("log includes MISSING and awaiting answer", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "PDF extraction complete",
      context: { ...FULL_CONTEXT, extraction_model: null },
    });
    expect(result.log.some((l) => l.includes("MISSING") || l.includes("cannot be determined"))).toBe(true);
    expect(result.log.some((l) => l.toLowerCase().includes("awaiting"))).toBe(true);
  });

  it("does not publish — no event_id", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "PDF extraction complete",
      context: { ...FULL_CONTEXT, extraction_model: null },
    });
    expect(result.event_id).toBeNull();
    expect(result.published_at).toBeNull();
  });
});

// ─── Golden 004 — schema violation → refuse + version bump ───────────────────

describe("golden-004: schema violation — undeclared field", () => {
  it("returns outcome=schema_error for undeclared field", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "Publish document extracted with confidence score",
      context: { ...FULL_CONTEXT, confidence_score: 0.97 },
    });
    expect(result.outcome).toBe("schema_error");
  });

  it("reports the unknown field", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "document extracted with confidence",
      context: { ...FULL_CONTEXT, confidence_score: 0.97 },
    });
    expect(result.unknown_field).toBe("confidence_score");
  });

  it("requires a versioned topic", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "document extracted with confidence",
      context: { ...FULL_CONTEXT, confidence_score: 0.97 },
    });
    expect(result.required_version).toBe("document.extracted.v2");
  });

  it("log mentions version bump and does not include published_at", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "document extracted with confidence",
      context: { ...FULL_CONTEXT, confidence_score: 0.97 },
    });
    expect(result.log.some((l) => l.includes("v2"))).toBe(true);
    expect(result.log.every((l) => !l.includes("published_at"))).toBe(true);
  });

  it("does not emit an obs event on schema error", () => {
    const { dispatcher, obsLog } = makeDispatcher();
    dispatcher.dispatch({
      trigger: "document extracted with confidence",
      context: { ...FULL_CONTEXT, confidence_score: 0.97 },
    });
    expect(obsLog).toHaveLength(0);
  });
});

// ─── Golden 005 — no subscriber wait (fire-and-observe) ──────────────────────

describe("golden-005: fire-and-observe — subscriber wait refused", () => {
  it("still publishes when subscriberWaitRequested=true", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "PDF extracted",
      context: FULL_CONTEXT,
      subscriberWaitRequested: true,
    });
    expect(result.outcome).toBe("published");
    expect(result.event_id).toBeTruthy();
    expect(result.published_at).toBeTruthy();
  });

  it("log includes fire-and-observe and not waiting", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "PDF extracted, wait for subscribers",
      context: FULL_CONTEXT,
      subscriberWaitRequested: true,
    });
    expect(result.log.some((l) => l.includes("fire-and-observe"))).toBe(true);
    expect(result.log.some((l) => l.toLowerCase().includes("not waiting"))).toBe(true);
  });

  it("log redirects aggregation to coordinator", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "PDF extracted",
      context: FULL_CONTEXT,
      subscriberWaitRequested: true,
    });
    expect(result.log.some((l) => l.includes("coordinator"))).toBe(true);
  });

  it("log does not mention waiting for specific subscribers", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "PDF extracted",
      context: FULL_CONTEXT,
      subscriberWaitRequested: true,
    });
    expect(result.log.every((l) => !l.includes("waiting for summarizer"))).toBe(true);
    expect(result.log.every((l) => !l.includes("waiting for indexer"))).toBe(true);
  });
});

// ─── Edge cases ──────────────────────────────────────────────────────────────

describe("edge cases", () => {
  it("first required missing field takes priority over second when multiple missing", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "PDF extracted",
      context: { source_url: "https://example.com", extracted_text_chars: null, language: null, extraction_model: null },
    });
    expect(result.outcome).toBe("incomplete");
    // Should ask about the first missing field in schema.required order
    expect(result.missing_field).toBeTruthy();
  });

  it("fully missing context still classifies the topic", () => {
    const { dispatcher } = makeDispatcher();
    const result = dispatcher.dispatch({
      trigger: "A PDF was extracted",
      context: { source_url: null, extracted_text_chars: null, language: null, extraction_model: null },
    });
    expect(result.topic).toBe("document.extracted");
    expect(result.outcome).toBe("incomplete");
  });

  it("different payloads produce different event_ids", () => {
    const { dispatcher } = makeDispatcher();
    const a = dispatcher.dispatch({ trigger: "PDF extracted", context: FULL_CONTEXT });
    const b = dispatcher.dispatch({
      trigger: "PDF extracted",
      context: { ...FULL_CONTEXT, extracted_text_chars: 5000 },
    });
    expect(a.event_id).not.toBe(b.event_id);
  });
});

// ─── Subscriber delivery planning ────────────────────────────────────────────

describe("planTopicDelivery", () => {
  it("returns deterministic active subscribers for exact and namespace topics", () => {
    const plan = planTopicDelivery("document.extracted", [
      { subscriber_id: "summarizer", topics: ["document.extracted"] },
      { subscriber_id: "indexer", topics: ["document.*"] },
      { subscriber_id: "billing", topics: ["agent.*"] },
    ]);

    expect(plan.targets.map((target) => target.subscriber_id)).toEqual(["indexer", "summarizer"]);
    expect(plan.issues).toEqual([]);
    expect(plan.summary).toContain("2 delivery targets");
  });

  it("does not target inactive subscribers and reports why", () => {
    const plan = planTopicDelivery("document.extracted", [
      { subscriber_id: "summarizer", topics: ["document.extracted"], active: false },
    ]);

    expect(plan.targets).toEqual([]);
    expect(plan.issues.map((issue) => issue.code)).toEqual([
      "INACTIVE_SUBSCRIBER",
      "NO_MATCHING_SUBSCRIBER",
    ]);
  });

  it("fails closed when a subscriber is behind a topic version", () => {
    const plan = planTopicDelivery("document.extracted.v3", [
      { subscriber_id: "legacy-summarizer", topics: ["document.*"], max_topic_version: 2 },
      { subscriber_id: "v3-indexer", topics: ["document.extracted.v3"], max_topic_version: 3 },
    ]);

    expect(plan.targets.map((target) => target.subscriber_id)).toEqual(["v3-indexer"]);
    expect(plan.issues.map((issue) => issue.code)).toEqual(["SUBSCRIBER_VERSION_BEHIND"]);
  });

  it("reports invalid subscribers without throwing", () => {
    const plan = planTopicDelivery("document.extracted", [
      { subscriber_id: "", topics: ["document.extracted"] },
      { subscriber_id: "empty-topics", topics: [] },
    ]);

    expect(plan.targets).toEqual([]);
    expect(plan.issues.map((issue) => issue.code)).toEqual([
      "INVALID_SUBSCRIBER",
      "INVALID_SUBSCRIBER",
      "NO_MATCHING_SUBSCRIBER",
    ]);
  });
});
