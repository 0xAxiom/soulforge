import { InMemoryVoiceReceiptLedger, runVoiceGate } from "../src/index.js";
import type { VoiceContract } from "../src/index.js";

const contract: VoiceContract = {
  mode: "tweet",
  draft: "Shipped gas-oracle returns 402 on the paid path. Agents can call it with x402 and retry with payment. https://clawbots.org/api/gas-oracle",
  topic: "gas oracle",
  intent: "announce a callable paid tool",
  destination: "@AxiomBot",
  facts: [{ claim: "gas-oracle returns 402", locked: true }],
  numbers: [{ value: "402", locked: true }],
  urls: [{ url: "https://clawbots.org/api/gas-oracle", locked: true, verified: true }],
  voice: {
    name: "Axiom",
    version: "voice-v1",
    traits: ["specific", "bounded", "receipt-first"],
    avoid: ["generic AI phrases"],
  },
  authority: {
    decision: "permitted",
    reservationId: "cap_static_demo",
    authorityObjectHash: "authority_static_demo",
  },
};

const ledger = new InMemoryVoiceReceiptLedger();
const result = runVoiceGate({ contract, job: "surface-b-toolpass-build", receiptLedger: ledger });

if (!result.ok || !result.receipt || !result.text) {
  console.error(JSON.stringify({ ok: false, blockedBy: result.blockedBy, reasons: result.reasons }, null, 2));
  process.exit(1);
}

const verification = ledger.verify({
  receiptId: result.receipt.receiptId,
  text: result.text,
  job: "surface-b-toolpass-build",
  mode: "live",
  dest: "@AxiomBot",
  consume: true,
});

console.log(JSON.stringify({
  ok: true,
  text: result.text,
  receipt_id: result.receipt.receiptId,
  text_sha256: result.receipt.textSha256,
  verification_ok: verification.ok,
  preserved_locks: result.packet.factualLocks,
}, null, 2));
