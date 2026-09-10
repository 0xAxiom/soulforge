# x402-gated-agent example

A copyable paid endpoint boundary for agents that should only run after an x402 payment has been verified. The example composes existing SoulForge endpoint primitives into one runnable handler:

1. validate the request body with Zod,
2. verify x402 amount, network, and pay-to address against the route contract,
3. reserve an `Idempotency-Key`,
4. rate-limit by paid payer address,
5. execute deterministic business logic,
6. commit a replayable idempotency response with safe receipt IDs.

It is local-only and facilitator-free: `paymentReceipt` is shaped like the receipt material a real x402 middleware/facilitator would hand to the route after settlement.

## Run

```bash
npx tsx endpoints/examples/x402-gated-agent/demo.ts
```

## Test

```bash
npm run test -- endpoints/examples/x402-gated-agent
```

## Production notes

- Keep `PAY_TO_ADDRESS` in environment config; do not hardcode a live wallet in source.
- Use persistent idempotency and rate-limit stores in serverless or multi-process deployments.
- Do not execute business logic on receipt-shaped data until `verifyX402Receipt()` returns `ok: true`.
- Persist only the safe receipt fields returned by the handler. Raw payment headers are not replay logs.
