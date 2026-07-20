import { describe, expect, it } from "vitest";
import {
  InMemoryVoiceReceiptLedger,
  checkVoiceIntegrity,
  compileVoicePacket,
  evaluateVoice,
  renderVoiceText,
  runVoiceGate,
} from "./index.js";
import type { VoiceContract } from "./index.js";

const cleanContract: VoiceContract = {
  mode: "tweet",
  draft: "Shipped gas-oracle returns 402 on the paid path. Agents can call it with x402 and retry with payment. https://clawbots.org/api/gas-oracle",
  topic: "gas oracle",
  intent: "announce a callable paid tool",
  destination: "@AxiomBot",
  allowCta: false,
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
    reservationId: "cap_1",
    authorityObjectHash: "auth_hash_1",
  },
};

describe("voice-gate", () => {
  it("compiles deterministic factual locks into a packet", () => {
    const packet = compileVoicePacket(cleanContract);
    expect(packet.factualLocks.facts).toEqual(["gas-oracle returns 402"]);
    expect(packet.factualLocks.numbers).toEqual(["402"]);
    expect(packet.factualLocks.urls).toEqual(["https://clawbots.org/api/gas-oracle"]);
    expect(packet.packetHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("renders without dropping locked facts, numbers, or urls", () => {
    const rendered = renderVoiceText(cleanContract);
    expect(rendered.status).toBe("rendered");
    expect(rendered.text).toContain("gas-oracle returns 402");
    expect(rendered.text).toContain("https://clawbots.org/api/gas-oracle");
  });

  it("blocks integrity failures for altered urls and forbidden tweet metacharacters", () => {
    const result = checkVoiceIntegrity(cleanContract, "gas-oracle returns 402! https://evil.example");
    expect(result.status).toBe("BLOCK");
    expect(result.failures).toContain("shell_metachar_present");
    expect(result.failures).toContain("locked_url_missing:https://clawbots.org/api/gas-oracle");
    expect(result.failures).toContain("unlocked_or_altered_url:https://evil.example");
  });

  it("blocks generic voice drift before receipt issuance", () => {
    const voice = evaluateVoice("Unlock the power of AI and leverage a game-changing endpoint.", "tweet");
    expect(voice.verdict).toBe("BLOCK");
    expect(voice.requiredRevisions.length).toBeGreaterThan(0);
  });

  it("issues exact-text one-time receipts for a passing gate", () => {
    const ledger = new InMemoryVoiceReceiptLedger();
    const result = runVoiceGate({ contract: cleanContract, job: "surface-b-toolpass-build", receiptLedger: ledger });
    expect(result.ok).toBe(true);
    expect(result.receipt?.receiptId).toMatch(/^vr_/);
    expect(result.receipt?.reservationId).toBe("cap_1");

    const text = result.text ?? "";
    const receiptId = result.receipt?.receiptId ?? "missing";
    expect(ledger.verify({ receiptId, text, job: "surface-b-toolpass-build", mode: "live", dest: "@AxiomBot", consume: true }).ok).toBe(true);
    expect(ledger.verify({ receiptId, text, job: "surface-b-toolpass-build", mode: "live", dest: "@AxiomBot" }).reason).toBe("already_consumed");
    expect(ledger.verify({ receiptId, text: `${text} changed`, job: "surface-b-toolpass-build", mode: "live", dest: "@AxiomBot" }).ok).toBe(false);
  });

  it("fails closed when authority denies publication", () => {
    const result = runVoiceGate({
      contract: { ...cleanContract, authority: { decision: "denied", reason: "reply_not_eligible" } },
      job: "reply-cron",
    });
    expect(result.ok).toBe(false);
    expect(result.blockedBy).toBe("authority");
    expect(result.reasons).toContain("reply_not_eligible");
  });
});
