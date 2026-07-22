import { describe, expect, it } from "vitest";
import { EndpointRouteContractSchema } from "./contracts.js";
import { verifyX402Receipt } from "./x402-receipt.js";

const now = new Date("2026-07-16T10:00:00.000Z");
const payTo = "0x1111111111111111111111111111111111111111";

const paidRoute = EndpointRouteContractSchema.parse({
  path: "/api/inspect",
  method: "POST",
  auth: "x402",
  description: "Inspect a URL after payment.",
  input_schema: { type: "object" },
  output_schema: { type: "object" },
  side_effects: ["fetches upstream URL"],
  emits_observability: ["latency", "error", "receipt"],
  replay: {
    deterministic: false,
    receipt_required: true,
    notes: "Replay uses captured response fixtures and payment receipt metadata.",
  },
  payment: {
    price_usd: "$0.010000",
    network: "base",
    pay_to_env: "PAY_TO_ADDRESS",
  },
});

const freeRoute = EndpointRouteContractSchema.parse({
  path: "/api/free",
  method: "POST",
  auth: "free",
  description: "Free route.",
  input_schema: { type: "object" },
  output_schema: { type: "object" },
  side_effects: [],
  emits_observability: ["latency", "error"],
  replay: {
    deterministic: true,
    receipt_required: false,
    notes: "No payment receipt required.",
  },
});

const validReceipt = {
  provider: "x402",
  network: "base",
  amount_usd: "0.01",
  payer: "0x2222222222222222222222222222222222222222",
  pay_to: payTo,
  receipt_id: "x402-demo-receipt-1",
  settled_at: "2026-07-16T09:59:59.000Z",
};

describe("verifyX402Receipt", () => {
  it("accepts a matching x402 receipt and returns an observability-safe receipt", () => {
    const result = verifyX402Receipt({
      route: paidRoute,
      receipt: validReceipt,
      expectedPayTo: payTo.toUpperCase().replace("0X", "0x"),
      now,
      traceId: "trace-x402-1",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);

    expect(result.receipt).toEqual({
      provider: "x402",
      route: "/api/inspect",
      receipt_id: "x402-demo-receipt-1",
      amount_usd: "0.01",
      network: "base",
      pay_to: payTo,
      verified_at: "2026-07-16T10:00:00.000Z",
      payer: "0x2222222222222222222222222222222222222222",
      settled_at: "2026-07-16T09:59:59.000Z",
      trace_id: "trace-x402-1",
    });
  });

  it("fails closed before paid business logic for missing or malformed receipts", () => {
    expect(verifyX402Receipt({ route: paidRoute, expectedPayTo: payTo, now })).toMatchObject({
      ok: false,
      code: "missing-receipt",
    });

    expect(
      verifyX402Receipt({ route: paidRoute, receipt: { provider: "x402" }, expectedPayTo: payTo, now })
    ).toMatchObject({ ok: false, code: "malformed-receipt" });
  });

  it("fails closed for non-paid routes and missing pay-to config", () => {
    expect(verifyX402Receipt({ route: freeRoute, receipt: validReceipt, expectedPayTo: payTo, now })).toMatchObject({
      ok: false,
      code: "non-paid-route",
    });

    expect(verifyX402Receipt({ route: paidRoute, receipt: validReceipt, now })).toMatchObject({
      ok: false,
      code: "missing-pay-to-config",
    });
  });

  it("fails closed when amount, network, or payee disagree with the route contract", () => {
    expect(
      verifyX402Receipt({
        route: paidRoute,
        receipt: { ...validReceipt, amount_usd: "$0.02" },
        expectedPayTo: payTo,
        now,
      })
    ).toMatchObject({ ok: false, code: "amount-mismatch" });

    expect(
      verifyX402Receipt({
        route: paidRoute,
        receipt: { ...validReceipt, network: "base-sepolia" },
        expectedPayTo: payTo,
        now,
      })
    ).toMatchObject({ ok: false, code: "network-mismatch" });

    expect(
      verifyX402Receipt({
        route: paidRoute,
        receipt: validReceipt,
        expectedPayTo: "0x3333333333333333333333333333333333333333",
        now,
      })
    ).toMatchObject({ ok: false, code: "payee-mismatch" });
  });
});
