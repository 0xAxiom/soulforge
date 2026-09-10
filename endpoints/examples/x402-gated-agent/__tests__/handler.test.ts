import { describe, expect, it } from "vitest";
import { MemoryIdempotencyStore, MemoryRateLimitStore } from "../../../src/index.js";
import { exampleReceipt, handleX402GatedBrief, type X402BriefResponse } from "../src/handler.js";

function stores() {
  return {
    idempotency: new MemoryIdempotencyStore<X402BriefResponse>(),
    rateLimit: new MemoryRateLimitStore(),
  };
}

const baseInput = {
  body: { topic: "x402 endpoint template", depth: "standard" as const },
  headers: { "idempotency-key": "x402-test-key-0001" },
  paymentReceipt: exampleReceipt(),
  expectedPayTo: "0x1111111111111111111111111111111111111111",
  now: new Date("2026-09-09T14:00:00.000Z"),
  traceId: "trace-test",
};

describe("handleX402GatedBrief", () => {
  it("verifies payment and executes only after replay/rate boundaries pass", () => {
    const result = handleX402GatedBrief({ ...baseInput, stores: stores() });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.response.receipts.payment_receipt_id).toBe("x402-gated-agent-example");
    expect(result.response.receipts.rate_limit_remaining).toBe(2);
    expect(result.response.brief.implementation_steps).toContain("Verify x402 amount, network, and pay-to configuration.");
  });

  it("replays matching completed idempotency keys without burning rate-limit again", () => {
    const shared = stores();
    const first = handleX402GatedBrief({ ...baseInput, stores: shared });
    const second = handleX402GatedBrief({ ...baseInput, stores: shared });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error(second.message);
    expect(second.headers["X-Idempotency-Action"]).toBe("replay");
    expect(second.response.receipts.rate_limit_remaining).toBe(2);
  });

  it("fails closed before business logic when payment is wrong", () => {
    const result = handleX402GatedBrief({
      ...baseInput,
      stores: stores(),
      paymentReceipt: exampleReceipt({ amount_usd: "0.020000" }),
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    expect(result.status).toBe(402);
    expect(result.code).toBe("amount-mismatch");
  });

  it("rate-limits by paid payer after three unique paid requests", () => {
    const shared = stores();
    for (let i = 0; i < 3; i += 1) {
      const result = handleX402GatedBrief({ ...baseInput, headers: { "idempotency-key": `rate-test-${i}` }, stores: shared });
      expect(result.ok).toBe(true);
    }

    const limited = handleX402GatedBrief({ ...baseInput, headers: { "idempotency-key": "rate-test-3" }, stores: shared });
    expect(limited.ok).toBe(false);
    if (limited.ok) throw new Error("expected limit");
    expect(limited.status).toBe(429);
    expect(limited.code).toBe("limited");
  });
});
