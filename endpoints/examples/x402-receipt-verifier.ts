import { EndpointRouteContractSchema, verifyX402Receipt } from "../src/index.js";

const route = EndpointRouteContractSchema.parse({
  path: "/api/brief",
  method: "POST",
  auth: "x402",
  description: "Return an agent-ready research brief after payment.",
  input_schema: { type: "object", properties: { topic: { type: "string" } } },
  output_schema: { type: "object", properties: { brief: { type: "string" } } },
  side_effects: ["calls research summarizer"],
  emits_observability: ["latency", "error", "receipt"],
  replay: {
    deterministic: false,
    receipt_required: true,
    notes: "Replay joins tool output to the x402 receipt id.",
  },
  payment: {
    price_usd: "$0.005",
    network: "base-sepolia",
    pay_to_env: "PAY_TO_ADDRESS",
  },
});

const result = verifyX402Receipt({
  route,
  expectedPayTo: "0x1111111111111111111111111111111111111111",
  receipt: {
    provider: "x402",
    network: "base-sepolia",
    amount_usd: "0.005000",
    payer: "0x2222222222222222222222222222222222222222",
    pay_to: "0x1111111111111111111111111111111111111111",
    receipt_id: "x402-example-receipt-2026-07-16",
    settled_at: "2026-07-16T09:59:59.000Z",
  },
  now: new Date("2026-07-16T10:00:00.000Z"),
  traceId: "trace-x402-example",
});

if (!result.ok) {
  throw new Error(`${result.code}: ${result.message}`);
}

console.log(
  JSON.stringify(
    {
      paid: true,
      route: result.receipt.route,
      receipt_id: result.receipt.receipt_id,
      amount_usd: result.receipt.amount_usd,
      network: result.receipt.network,
      safe_receipt: result.receipt,
    },
    null,
    2
  )
);
