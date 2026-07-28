# endpoints/src/rate-limit

Reusable fixed-window rate-limit boundary for SoulForge endpoint routes.

## What it does

`checkRateLimit()` reserves one request against a `(route, subject)` bucket before business logic runs. It returns HTTP-shaped results:

- `ok: true` with `RateLimit-*` headers and an observability-safe receipt when execution may continue.
- `ok: false`, `status: 429`, `code: "limited"`, headers, and a receipt when the caller exhausted the window.
- `ok: false`, `status: 401`, `code: "missing-subject"` when `requireSubject` is enabled and no caller identity exists.

Receipts include a stable `subject_id` plus SHA-256 bucket hash. They never include API keys, raw request bodies, or tool outputs.

## Usage

```ts
import { MemoryRateLimitStore, checkRateLimit } from "./endpoints/src/index.js";

const store = new MemoryRateLimitStore();
const limited = checkRateLimit({
  store,
  route: "/api/run",
  limit: 30,
  windowMs: 60_000,
  subjectId: apiKeyReceipt.principal_id,
  requireSubject: true,
  traceId: trace.trace_id,
});

if (!limited.ok) {
  return Response.json({ error: limited.code }, { status: limited.status, headers: limited.headers });
}

// limited.receipt is safe to persist before running the endpoint handler.
```

Use `subjectId` from a verified API key, wallet address, x402 payer, or authenticated principal. For free anonymous routes, pass `ip`; for authenticated or paid routes, set `requireSubject: true` so missing identity fails closed instead of creating an anonymous bucket.

## Failure behavior

- Invalid `limit` or `windowMs` returns `invalid-limit` with status `500`.
- Missing required identity returns `missing-subject` with status `401`.
- Exhausted buckets return `limited` with status `429` and `Retry-After`.

## Persistence note

`MemoryRateLimitStore` is deterministic and enough for local examples/tests. Production serverless endpoints should provide a shared store (Redis, Durable Object, SQLite, etc.) implementing `RateLimitStore` so buckets survive cold starts.

## Verify

```bash
npm run test -- endpoints/src/rate-limit.test.ts
npx tsx endpoints/examples/rate-limit-boundary.ts
```
