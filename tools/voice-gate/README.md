# tools/voice-gate

Deterministic VoiceOS-style gate for agent public text. It turns a content contract into a publishable exact-text artifact only after four boundaries pass:

1. **Render** — normalize the draft without dropping locked facts, numbers, or URLs.
2. **Integrity** — hard deterministic checks for length, locked claims, URL preservation, secrets, private paths, unsafe hype, parked-lane revival, and unauthorized CTAs.
3. **Voice eval** — independent heuristic evaluator for generic phrasing, self-parody, cold-reader usefulness, and channel fit.
4. **Receipt** — exact-text SHA-256 receipt bound to job, mode, destination, authority, and optional cap reservation.

This is the reusable SoulForge version of the VoiceOS pattern used by Axiom's Twitter cron wrapper. It does **not** post. It produces the artifact a publishing boundary can verify before sending.

## Usage

```typescript
import { InMemoryVoiceReceiptLedger, runVoiceGate } from "./tools/voice-gate/src/index.js";

const ledger = new InMemoryVoiceReceiptLedger();
const result = runVoiceGate({
  job: "surface-b-toolpass-build",
  receiptLedger: ledger,
  contract: {
    mode: "tweet",
    draft: "Shipped gas-oracle returns 402 on the paid path. Agents can call it with x402 and retry with payment. https://clawbots.org/api/gas-oracle",
    destination: "@AxiomBot",
    facts: [{ claim: "gas-oracle returns 402", locked: true }],
    numbers: [{ value: "402", locked: true }],
    urls: [{ url: "https://clawbots.org/api/gas-oracle", locked: true, verified: true }],
    voice: { name: "Axiom", version: "voice-v1", traits: ["specific", "bounded"] },
    authority: { decision: "permitted", reservationId: "cap_1" },
  },
});

if (!result.ok) throw new Error(`${result.blockedBy}: ${result.reasons.join(",")}`);
console.log(result.text);
console.log(result.receipt?.receiptId);
```

## Content contract

| Field | Purpose |
| --- | --- |
| `mode` | Channel shape: `tweet`, `reply`, `quote`, `thread`, `correction`, `refusal`, or `essay`. |
| `draft` | Candidate text. Empty drafts skip instead of producing weak posts. |
| `facts[].claim locked: true` | Claims that must survive byte-for-byte. |
| `numbers[].value locked: true` | Numbers that must survive byte-for-byte. |
| `urls[].url locked: true` | URLs that must survive byte-for-byte. Any unlisted URL blocks. |
| `allowCta` | Defaults false. Blocks `mint now`, `buy`, `ape`, `join now`, and similar CTAs unless explicitly allowed. |
| `voice` | Provider-agnostic profile metadata used for packet hashing and prompt/eval context. |
| `authority` | External publication decision. `denied` fails closed before receipt issuance. |

## Failure behavior

- Lost locked fact, number, or URL: `blockedBy: "render"` or `blockedBy: "integrity"`.
- Secret/private-path pattern: `blockedBy: "integrity"`.
- Generic AI phrase or motif spam: `blockedBy: "voice"`.
- External authority denial: `blockedBy: "authority"`.
- Receipt reuse, text tampering, wrong job/mode/destination, or expiry: `verify(...).ok === false`.

Receipts intentionally store hashes and metadata, not raw secrets or tool outputs.

## Run

```bash
npx tsx tools/voice-gate/examples/demo.ts
npm run test -- tools/voice-gate
```

The demo prints the final text, receipt id, text hash, and verification status.
