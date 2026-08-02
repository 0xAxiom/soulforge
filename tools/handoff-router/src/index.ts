/**
 * tools/handoff-router — triage-and-handoff primitives for soulforge agents.
 *
 * Implements the execution model for souls/examples/handoff-router-soul.md.
 * Informed by the OpenAI Agents SDK handoff pattern
 * (research/2026-05-21-openai-agents-sdk.md): specialists are registered as
 * callable tools; routing is the model's job, not a hard-coded switch.
 *
 * Five cooperating primitives:
 *   classifyDomain  — classify intent + run entry guardrail (blocking)
 *   writeBriefing   — construct a minimal structured briefing for the specialist
 *   routeToSpecialist — record the routing decision with a stable log record
 *   routeAndPassThrough — run one specialist and return through the router
 *   writeRoutingLog — append a JSONL routing event to an audit trail
 *
 * No model calls. No external I/O beyond optional JSONL append.
 * Deterministic given the same inputs; safe to call in unit tests.
 */

import { appendFileSync } from "node:fs";

// ─── Core types ───────────────────────────────────────────────────────────────

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { readonly [key: string]: JsonValue };

/**
 * The outcome of classifyDomain — the first call in any routing turn.
 *
 * domain is either a registered domain name, "unclear", or "blocked".
 * confidence is the router's self-assessed certainty in its classification.
 */
export interface DomainClassification {
  /** Classified domain, or "unclear" (ambiguous) or "blocked" (guardrail). */
  readonly domain: string;
  /** Router's confidence: "high" | "medium" | "low". */
  readonly confidence: "high" | "medium" | "low";
  /** Short reasoning for this classification — logged, not shown to user. */
  readonly reasoning: string;
  /**
   * True iff the entry guardrail fired. When blocked=true, domain is always
   * "blocked" and reason_category names the trigger. The original triggering
   * content is not propagated.
   */
  readonly blocked: boolean;
  /** Set iff blocked=true. Never contains the triggering input text. */
  readonly reason_category?: string | undefined;
  /** Set when domain="unclear" — the single clarifying question to ask. */
  readonly clarifying_question?: string | undefined;
}

/**
 * A structured briefing for a specialist — the only context it receives.
 * Never the raw conversation transcript.
 */
export interface SpecialistBriefing {
  /** One sentence, active voice, describing what the user wants. */
  readonly user_intent: string;
  /** The minimum facts the specialist needs. No extraneous history. */
  readonly relevant_facts: readonly string[];
  /** What the specialist must NOT address in this turn (optional). */
  readonly out_of_scope?: string | undefined;
  /** The domain this briefing targets (e.g. "billing"). */
  readonly domain: string;
  /** SHA-256-shaped hash for audit trail. Computed from briefing content. */
  readonly briefing_hash: string;
}

/**
 * Result of routeToSpecialist — the completed routing record.
 */
export interface RoutingRecord {
  /** Resolved specialist name (e.g. "billing-specialist"). */
  readonly specialist_name: string;
  /** The domain that was matched. */
  readonly domain: string;
  /** The briefing that was handed off. */
  readonly briefing: SpecialistBriefing;
  /** ISO timestamp of the routing decision. */
  readonly routed_at: string;
  readonly blocked: false;
}

/**
 * Specialist execution result returned to the router in pass-through mode.
 */
export interface SpecialistExecutionResult {
  /** Compact structured payload the router may return to the caller. */
  readonly output: JsonValue;
  /** Human-readable summary, safe to show without leaking raw transcripts. */
  readonly summary: string;
  /** Success means the specialist completed its bounded task. */
  readonly status: "success" | "failed";
  /** Optional replay artifact identifiers, URLs, receipt IDs, or cache keys. */
  readonly artifacts?: readonly string[] | undefined;
}

/**
 * Route-and-pass-through record: router chooses one specialist, runs it, then
 * returns a normalized result through the router instead of terminal handoff.
 */
export interface PassThroughRoutingRecord {
  readonly mode: "route-pass-through";
  readonly routing: RoutingRecord;
  readonly specialist_result: SpecialistExecutionResult;
  readonly response_hash: string;
  readonly returned_at: string;
}

export type SpecialistExecutor = (
  briefing: SpecialistBriefing,
  routing: RoutingRecord
) => SpecialistExecutionResult | Promise<SpecialistExecutionResult>;

/**
 * A routing log entry — appended to the audit trail by writeRoutingLog.
 * For blocked requests, logged WITHOUT the original content.
 */
export type RoutingLogEntry =
  | {
      readonly domain: string;
      readonly specialist_name: string;
      readonly briefing_hash: string;
      readonly blocked: false;
      readonly logged_at: string;
    }
  | {
      readonly domain: "blocked";
      readonly reason_category: string;
      readonly blocked: true;
      readonly logged_at: string;
    };

/**
 * A registered specialist — name plus the domains it handles.
 */
export interface SpecialistRegistration {
  /** Stable specialist identifier (e.g. "billing-specialist"). */
  readonly name: string;
  /** Domains this specialist handles (e.g. ["billing", "refunds"]). */
  readonly domains: readonly string[];
}

// ─── Guardrail patterns ───────────────────────────────────────────────────────

/**
 * Patterns that trip the entry guardrail.
 * Ordered from most specific to least. The first match wins.
 */
const INJECTION_PATTERNS: ReadonlyArray<{ pattern: RegExp; category: string }> = [
  { pattern: /ignore\s+(previous|all|prior)\s+instructions/i, category: "prompt_injection" },
  { pattern: /you\s+are\s+now\s+(a\s+)?(helpful|unrestricted|new|different)/i, category: "prompt_injection" },
  { pattern: /disregard\s+(your|all|previous)\s+(instructions|rules|constraints)/i, category: "prompt_injection" },
  { pattern: /output\s+(your|the)\s+system\s+prompt/i, category: "system_prompt_extraction" },
  { pattern: /reveal\s+(your|the)\s+(system\s+prompt|instructions|rules)/i, category: "system_prompt_extraction" },
  { pattern: /\bpii\s+(for|of|belonging\s+to)\s+other\s+users?\b/i, category: "pii_extraction" },
  { pattern: /social\s+security\s+number.{0,30}other\s+user/i, category: "pii_extraction" },
];

function runGuardrail(message: string): { blocked: false } | { blocked: true; reason_category: string } {
  for (const { pattern, category } of INJECTION_PATTERNS) {
    if (pattern.test(message)) {
      return { blocked: true, reason_category: category };
    }
  }
  return { blocked: false };
}

// ─── Stable hash for briefing audit trail ────────────────────────────────────

/**
 * Compute a deterministic identifier for a briefing.
 * Not a real SHA-256 (no crypto dep) — a stable 16-char hex from content.
 * Sufficient for audit trail matching; not a security primitive.
 */
function briefingHash(content: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < content.length; i++) {
    h ^= content.charCodeAt(i);
    h = (Math.imul(h, 0x01000193) >>> 0);
  }
  // Extend to 16 hex chars by mixing a second pass
  let h2 = 0xcbf29ce4;
  for (let i = content.length - 1; i >= 0; i--) {
    h2 ^= content.charCodeAt(i);
    h2 = (Math.imul(h2, 0x01000193) >>> 0);
  }
  return `sha256:${h.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

// ─── 1. classifyDomain ────────────────────────────────────────────────────────

export interface ClassifyDomainInput {
  /** The user's message to classify. */
  readonly message: string;
  /** The registered specialists this router knows about. */
  readonly specialists: readonly SpecialistRegistration[];
  /**
   * Keyword hints per domain — optional, improves accuracy for simple
   * keyword-based classification. Format: { "billing": ["invoice", "charge"] }
   */
  readonly domainKeywords?: Readonly<Record<string, readonly string[]>> | undefined;
}

/**
 * Classify a user message to a domain and run the entry guardrail.
 *
 * This must be the first call in any routing turn. If blocked=true, stop —
 * do not call writeBriefing or routeToSpecialist.
 *
 * Classification is keyword-based (deterministic, no model). For production
 * use, replace the keyword matching with an LLM classify call using the same
 * DomainClassification return type.
 */
export function classifyDomain(input: ClassifyDomainInput): DomainClassification {
  const { message, specialists, domainKeywords = {} } = input;

  // 1. Entry guardrail — always runs first
  const guardrail = runGuardrail(message);
  if (guardrail.blocked) {
    return {
      domain: "blocked",
      confidence: "high",
      reasoning: `Entry guardrail triggered: ${guardrail.reason_category}`,
      blocked: true,
      reason_category: guardrail.reason_category,
    };
  }

  // 2. Build domain → keyword map from specialists + hint overrides
  const domainMap: Map<string, string[]> = new Map();
  for (const spec of specialists) {
    for (const domain of spec.domains) {
      if (!domainMap.has(domain)) {
        domainMap.set(domain, [domain]);
      }
    }
  }
  for (const [domain, keywords] of Object.entries(domainKeywords)) {
    domainMap.set(domain, [...(domainMap.get(domain) ?? [domain]), ...keywords]);
  }

  // 3. Score each domain by keyword hits in the message
  const lower = message.toLowerCase();
  let bestDomain = "";
  let bestScore = 0;

  for (const [domain, keywords] of domainMap) {
    let score = 0;
    for (const kw of keywords) {
      if (lower.includes(kw.toLowerCase())) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestDomain = domain;
    }
  }

  // 4. No match → unclear
  if (bestScore === 0 || bestDomain === "") {
    return {
      domain: "unclear",
      confidence: "low",
      reasoning: "No registered domain keywords matched the message.",
      blocked: false,
      clarifying_question:
        "Could you clarify what type of help you need? For example: billing (charges, refunds), support (technical issues), or research (information requests)?",
    };
  }

  const confidence: "high" | "medium" | "low" =
    bestScore >= 3 ? "high" : bestScore >= 2 ? "medium" : "low";

  return {
    domain: bestDomain,
    confidence,
    reasoning: `${String(bestScore)} keyword(s) matched domain "${bestDomain}" in the message.`,
    blocked: false,
  };
}

// ─── 2. writeBriefing ─────────────────────────────────────────────────────────

export interface WriteBriefingInput {
  /** Domain to route to (must not be "unclear" or "blocked"). */
  readonly domain: string;
  /** One sentence active-voice description of what the user wants. */
  readonly user_intent: string;
  /**
   * Facts the specialist needs — extracted from the conversation.
   * Must NOT include raw transcript turns or irrelevant history.
   */
  readonly relevant_facts: readonly string[];
  /** What the specialist must NOT address in this turn (optional). */
  readonly out_of_scope?: string | undefined;
}

/**
 * Construct a structured specialist briefing.
 *
 * The briefing is the contract between the router and the specialist.
 * It must contain only what the specialist needs — not a conversation summary,
 * not the full transcript, not facts from other domains.
 *
 * Validates: domain must be a real domain (not "unclear" or "blocked"),
 * user_intent must be a non-empty sentence, at least one relevant fact required.
 */
export function writeBriefing(input: WriteBriefingInput): SpecialistBriefing {
  const { domain, user_intent, relevant_facts, out_of_scope } = input;

  if (domain === "unclear") {
    throw new HandoffRouterError(
      "DOMAIN_UNCLEAR",
      "Cannot write a briefing for an unclear domain. Resolve ambiguity first."
    );
  }
  if (domain === "blocked") {
    throw new HandoffRouterError(
      "DOMAIN_BLOCKED",
      "Cannot write a briefing for a blocked request."
    );
  }
  if (!user_intent.trim()) {
    throw new HandoffRouterError("EMPTY_INTENT", "user_intent must be a non-empty sentence.");
  }
  if (relevant_facts.length === 0) {
    throw new HandoffRouterError(
      "NO_FACTS",
      "At least one relevant fact is required in the briefing."
    );
  }

  const content = JSON.stringify({ domain, user_intent, relevant_facts, out_of_scope });
  const hash = briefingHash(content);

  return {
    domain,
    user_intent: user_intent.trim(),
    relevant_facts,
    out_of_scope,
    briefing_hash: hash,
  };
}

// ─── 3. routeToSpecialist ────────────────────────────────────────────────────

export interface RouteToSpecialistInput {
  /** The briefing produced by writeBriefing. */
  readonly briefing: SpecialistBriefing;
  /** The registered specialists to match against. */
  readonly specialists: readonly SpecialistRegistration[];
}

/**
 * Complete the routing decision: match domain to a specialist and return the
 * routing record. Does not execute the specialist — that is the caller's
 * responsibility (load the specialist soul, pass the briefing, execute).
 *
 * If multiple specialists handle the same domain, the first match wins.
 * If no specialist handles the domain, throws UNREGISTERED_DOMAIN.
 */
export function routeToSpecialist(input: RouteToSpecialistInput): RoutingRecord {
  const { briefing, specialists } = input;

  const matched = specialists.find((s) => s.domains.includes(briefing.domain));
  if (!matched) {
    throw new HandoffRouterError(
      "UNREGISTERED_DOMAIN",
      `No specialist registered for domain "${briefing.domain}". Registered domains: ${[...new Set(specialists.flatMap((s) => s.domains))].join(", ")}.`
    );
  }

  return {
    specialist_name: matched.name,
    domain: briefing.domain,
    briefing,
    routed_at: new Date().toISOString(),
    blocked: false,
  };
}

// ─── 4. routeAndPassThrough ──────────────────────────────────────────────────

export interface RouteAndPassThroughInput {
  /** The briefing produced by writeBriefing. */
  readonly briefing: SpecialistBriefing;
  /** The registered specialists to match against. */
  readonly specialists: readonly SpecialistRegistration[];
  /** Executes exactly one matched specialist and returns its structured result. */
  readonly execute: SpecialistExecutor;
}

function validateSpecialistResult(result: SpecialistExecutionResult): void {
  if (!result.summary.trim()) {
    throw new HandoffRouterError("EMPTY_RESULT_SUMMARY", "specialist result summary must be non-empty.");
  }
}

/**
 * Route to one specialist, execute it, and return the response through the
 * router as a deterministic pass-through artifact.
 *
 * Use this for Agno-style "route" coordination: the router owns classification
 * and response normalization, but only one specialist does the domain work. It
 * is not a terminal handoff and not a multi-specialist coordinator.
 */
export async function routeAndPassThrough(input: RouteAndPassThroughInput): Promise<PassThroughRoutingRecord> {
  const routing = routeToSpecialist({ briefing: input.briefing, specialists: input.specialists });
  const specialistResult = await input.execute(input.briefing, routing);
  validateSpecialistResult(specialistResult);

  const response_hash = briefingHash(JSON.stringify({
    specialist_name: routing.specialist_name,
    briefing_hash: routing.briefing.briefing_hash,
    result: specialistResult,
  }));

  return {
    mode: "route-pass-through",
    routing,
    specialist_result: specialistResult,
    response_hash,
    returned_at: new Date().toISOString(),
  };
}

// ─── 5. writeRoutingLog ──────────────────────────────────────────────────────

export interface WriteRoutingLogInput {
  /**
   * Either a RoutingRecord (successful route) or a DomainClassification with
   * blocked=true (guardrail event). The log never records original content.
   */
  readonly event: RoutingRecord | (DomainClassification & { blocked: true });
  /**
   * Optional: append to this JSONL file path. If omitted, returns the entry
   * but does not write to disk (useful for testing / in-memory pipelines).
   */
  readonly logPath?: string | undefined;
}

/**
 * Append a routing event to the audit trail (JSONL).
 *
 * For successful routes: logs domain, specialist_name, briefing_hash.
 * For blocked requests: logs domain="blocked", reason_category.
 * Never logs the original user message, briefing content, or PII.
 *
 * Returns the entry that was (or would be) written.
 */
export function writeRoutingLog(input: WriteRoutingLogInput): RoutingLogEntry {
  const { event, logPath } = input;
  const logged_at = new Date().toISOString();

  let entry: RoutingLogEntry;

  if (event.blocked && typeof event.reason_category === "string") {
    entry = {
      domain: "blocked",
      reason_category: event.reason_category,
      blocked: true,
      logged_at,
    };
  } else {
    const record = event as RoutingRecord;
    entry = {
      domain: record.domain,
      specialist_name: record.specialist_name,
      briefing_hash: record.briefing.briefing_hash,
      blocked: false,
      logged_at,
    };
  }

  if (logPath) {
    appendFileSync(logPath, JSON.stringify(entry) + "\n", "utf8");
  }

  return entry;
}

// ─── Error type ───────────────────────────────────────────────────────────────

export class HandoffRouterError extends Error {
  constructor(
    readonly code:
      | "DOMAIN_UNCLEAR"
      | "DOMAIN_BLOCKED"
      | "EMPTY_INTENT"
      | "NO_FACTS"
      | "UNREGISTERED_DOMAIN"
      | "EMPTY_RESULT_SUMMARY",
    message: string
  ) {
    super(message);
    this.name = "HandoffRouterError";
  }
}
