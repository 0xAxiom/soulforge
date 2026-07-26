# endpoint idempotency boundary

`idempotency.ts` provides a fail-closed guard for endpoint routes where repeating a request would duplicate an economic or external side effect.

## API

- `checkIdempotency(input)` — validates the `Idempotency-Key`, hashes the request fingerprint, reserves first execution, replays completed matches, and rejects conflicts/in-flight duplicates.
- `commitIdempotency(input)` — marks a reserved request as completed and stores the replay response.
- `MemoryIdempotencyStore` — local/demo implementation of the minimal store contract. Use a durable database-backed store in production.

## Failure behavior

- missing/malformed key: `400`
- key reused for different route/body/method: `409`
- same key still in progress: `409`
- expired or missing reservation: fail closed

## Verify

```bash
npm run test -- endpoints/src/idempotency.test.ts
npx tsx endpoints/examples/idempotency-boundary.ts
```
