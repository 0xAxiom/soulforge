# Idempotency boundary demo

This static demo shows the reusable endpoint idempotency verifier reserving a first request, committing a response, then replaying the stored response for the same `Idempotency-Key` and request fingerprint.

Run it from the repo root:

```bash
npx tsx endpoints/examples/idempotency-boundary.ts
```

Expected behavior:

- first request returns `action: "execute"` before business logic runs
- commit stores a completed response receipt
- duplicate request returns `action: "replay"` with the original status/response
- plaintext idempotency keys are not returned in receipts
