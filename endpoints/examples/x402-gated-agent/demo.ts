import { MemoryIdempotencyStore, MemoryRateLimitStore } from "../../src/index.js";
import { exampleReceipt, handleX402GatedBrief, type X402BriefResponse } from "./src/handler.js";

const stores = {
  idempotency: new MemoryIdempotencyStore<X402BriefResponse>(),
  rateLimit: new MemoryRateLimitStore(),
};

const result = handleX402GatedBrief({
  body: { topic: "Base-native agent receipts", audience: "endpoint builders", depth: "standard" },
  headers: { "idempotency-key": "paid-brief-demo-0001" },
  paymentReceipt: exampleReceipt(),
  expectedPayTo: "0x1111111111111111111111111111111111111111",
  stores,
  now: new Date("2026-09-09T14:00:00.000Z"),
  traceId: "trace-x402-gated-agent-demo",
});

if (!result.ok) {
  throw new Error(`${result.code}: ${result.message}`);
}

console.log(JSON.stringify(result.response, null, 2));
