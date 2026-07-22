import { z } from "zod";
import { EndpointPaymentReceiptSchema } from "./contracts.js";
import type { EndpointPaymentReceipt, EndpointRouteContract } from "./contracts.js";

export const X402ReceiptVerificationErrorCodeSchema = z.enum([
  "non-paid-route",
  "missing-receipt",
  "malformed-receipt",
  "amount-mismatch",
  "network-mismatch",
  "missing-pay-to-config",
  "payee-mismatch",
]);
export type X402ReceiptVerificationErrorCode = z.infer<typeof X402ReceiptVerificationErrorCodeSchema>;

export const X402ReceiptVerificationReceiptSchema = z.object({
  provider: z.literal("x402"),
  route: z.string().regex(/^\/[a-zA-Z0-9/_-]*$/),
  receipt_id: z.string().min(1),
  amount_usd: z.string().regex(/^\$?[0-9]+(\.[0-9]{1,6})?$/),
  network: z.enum(["base", "base-sepolia"]),
  pay_to: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  verified_at: z.iso.datetime(),
  payer: z.string().min(1).optional(),
  settled_at: z.iso.datetime().optional(),
  trace_id: z.string().min(1).optional(),
});
export type X402ReceiptVerificationReceipt = z.infer<typeof X402ReceiptVerificationReceiptSchema>;

export interface VerifyX402ReceiptInput {
  /** Route contract for the endpoint about to run. Must be auth: x402. */
  route: EndpointRouteContract;
  /** Raw receipt material from x402 middleware/facilitator. */
  receipt?: unknown;
  /** Configured settlement address, usually process.env[route.payment.pay_to_env]. */
  expectedPayTo?: string;
  /** Override current time for deterministic tests. */
  now?: Date;
  /** Trace id copied into the safe receipt for observability joins. */
  traceId?: string;
}

export type VerifyX402ReceiptResult =
  | {
      ok: true;
      receipt: X402ReceiptVerificationReceipt;
      payment: EndpointPaymentReceipt;
    }
  | { ok: false; code: X402ReceiptVerificationErrorCode; message: string };

function normalizeUsdMicros(value: string): bigint {
  const withoutDollar = value.startsWith("$") ? value.slice(1) : value;
  const [whole = "0", fraction = ""] = withoutDollar.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
}

function normalizeAddress(value: string): string {
  return value.toLowerCase();
}

function buildSafeReceipt(input: VerifyX402ReceiptInput, payment: EndpointPaymentReceipt): X402ReceiptVerificationReceipt {
  const draft: z.input<typeof X402ReceiptVerificationReceiptSchema> = {
    provider: "x402",
    route: input.route.path,
    receipt_id: payment.receipt_id,
    amount_usd: payment.amount_usd,
    network: payment.network,
    pay_to: payment.pay_to,
    verified_at: (input.now ?? new Date()).toISOString(),
  };

  if (payment.payer !== undefined) draft.payer = payment.payer;
  if (payment.settled_at !== undefined) draft.settled_at = payment.settled_at;
  if (input.traceId !== undefined) draft.trace_id = input.traceId;

  return X402ReceiptVerificationReceiptSchema.parse(draft);
}

/**
 * Verify an x402 payment receipt before executing paid endpoint business logic.
 *
 * This is intentionally narrower than facilitator settlement: route handlers use
 * it after their x402 middleware has produced receipt material, then fail closed
 * unless the receipt matches the route's declared price, network, and pay-to
 * config. The returned receipt omits raw payment headers and is safe for
 * observability/replay logs.
 */
export function verifyX402Receipt(input: VerifyX402ReceiptInput): VerifyX402ReceiptResult {
  if (input.route.auth !== "x402") {
    return { ok: false, code: "non-paid-route", message: "x402 receipts are only valid for x402 routes" };
  }
  if (input.receipt === undefined) {
    return { ok: false, code: "missing-receipt", message: "x402 payment receipt is required" };
  }
  if (input.expectedPayTo === undefined || input.expectedPayTo.trim() === "") {
    return { ok: false, code: "missing-pay-to-config", message: "Configured pay-to address is required" };
  }

  const parsed = EndpointPaymentReceiptSchema.safeParse(input.receipt);
  if (!parsed.success) {
    return { ok: false, code: "malformed-receipt", message: "x402 payment receipt did not match the endpoint receipt schema" };
  }

  const payment = parsed.data;
  const routePayment = input.route.payment;
  if (routePayment === undefined) {
    return { ok: false, code: "non-paid-route", message: "x402 route is missing payment contract metadata" };
  }

  if (normalizeUsdMicros(payment.amount_usd) !== normalizeUsdMicros(routePayment.price_usd)) {
    return { ok: false, code: "amount-mismatch", message: "x402 receipt amount does not match route price" };
  }
  if (payment.network !== routePayment.network) {
    return { ok: false, code: "network-mismatch", message: "x402 receipt network does not match route payment network" };
  }
  if (normalizeAddress(payment.pay_to) !== normalizeAddress(input.expectedPayTo.trim())) {
    return { ok: false, code: "payee-mismatch", message: "x402 receipt pay-to address does not match configured recipient" };
  }

  return { ok: true, payment, receipt: buildSafeReceipt(input, payment) };
}
