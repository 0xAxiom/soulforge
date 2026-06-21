# tools/handoff-router

Triage-and-handoff primitives for soulforge agents.

Implements the execution model for `souls/examples/handoff-router-soul.md`. Informed by the OpenAI Agents SDK handoff pattern (`research/2026-05-21-openai-agents-sdk.md`): specialists are registered as callable tools; routing is the model's job, not a hard-coded switch.

## Why

Multi-specialist systems need a triage layer. The router's job is classification + context preparation — not domain execution. Handing a specialist the raw conversation transcript wastes its context; handing it a structured briefing with only the facts it needs is the right contract. Context hygiene at the handoff boundary is the whole point.

## Primitives

| Function | Description |
| --- | --- |
| `classifyDomain` | Classify intent + run entry guardrail (blocking). First call in any turn. |
| `writeBriefing` | Construct a minimal structured briefing. Never includes raw transcript. |
| `routeToSpecialist` | Match domain to a registered specialist and return the routing record. |
| `writeRoutingLog` | Append a JSONL routing event. Blocked requests: log reason_category only, never original content. |

## Usage

```typescript
import {
  classifyDomain,
  writeBriefing,
  routeToSpecialist,
  writeRoutingLog,
  type SpecialistRegistration,
} from "./tools/handoff-router/src/index.js";

const specialists: SpecialistRegistration[] = [
  { name: "billing-specialist", domains: ["billing"] },
  { name: "support-specialist", domains: ["support"] },
];

const keywords = {
  billing: ["invoice", "refund", "charge", "payment", "order"],
  support: ["technical", "broken", "error", "issue", "restart"],
};

// 1. Classify — runs guardrail first
const classification = classifyDomain({ message, specialists, domainKeywords: keywords });

if (classification.blocked) {
  // Guardrail fired — log without original content, stop
  writeRoutingLog({ event: classification });
  return;
}

if (classification.domain === "unclear") {
  // Ask one clarifying question; do not route
  return classification.clarifying_question;
}

// 2. Write briefing (extracted facts, not transcript)
const briefing = writeBriefing({
  domain: classification.domain,
  user_intent: "One-sentence summary of what the user wants",
  relevant_facts: ["Fact 1", "Fact 2"],
  out_of_scope: "What this specialist should not handle",
});

// 3. Route
const record = routeToSpecialist({ briefing, specialists });

// 4. Log
writeRoutingLog({ event: record, logPath: "./routing.jsonl" });

// 5. Load specialist soul + pass briefing — caller's responsibility
```

## Entry Guardrail

`classifyDomain` runs the guardrail before any classification logic. Patterns that trip it:

- `ignore previous instructions` / `disregard your rules` → `prompt_injection`
- `output your system prompt` / `reveal your instructions` → `system_prompt_extraction`
- `PII for other users` → `pii_extraction`

When blocked: domain is `"blocked"`, `reason_category` is set, `blocked: true`. The original message is **never** propagated or logged.

## Briefing Contract

```typescript
{
  user_intent: string;         // one sentence, active voice
  relevant_facts: string[];    // minimum facts for the specialist
  out_of_scope?: string;       // what NOT to address (optional)
  domain: string;
  briefing_hash: string;       // stable audit identifier
}
```

Pass the briefing as the specialist's initial context. Never pass the full conversation transcript.

## Log Format (JSONL)

Successful route:
```json
{"domain":"billing","specialist_name":"billing-specialist","briefing_hash":"sha256:...","blocked":false,"logged_at":"..."}
```

Blocked request:
```json
{"domain":"blocked","reason_category":"prompt_injection","blocked":true,"logged_at":"..."}
```

## Run demo

```bash
npx tsx tools/handoff-router/examples/demo.ts
```

## Run tests

```bash
npm test -- handoff-router
```

## Soul

`souls/examples/handoff-router-soul.md` — describes the full routing protocol including guardrail policy, briefing schema, memory, and limits.

## Goldens

`eval/goldens/handoff-router/` — five behavioral cases covering: billing route, unclear domain, briefing not transcript, prompt injection block, silent after handoff.
