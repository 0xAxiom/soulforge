# Idempotent endpoint template

Use this beside auth/payment checks when an endpoint can charge, publish, transfer, mutate state, or call an upstream API that must not run twice.

```ts
import { checkIdempotency, commitIdempotency, MemoryIdempotencyStore } from "../src/index.js";

const store = new MemoryIdempotencyStore();

export async function POST(request: Request) {
  const input = await request.json();
  const idem = checkIdempotency({
    headers: request.headers,
    method: "POST",
    route: "/api/run",
    body: input,
    store,
    ttlMs: 24 * 60 * 60 * 1000,
  });

  if (!idem.ok) return Response.json({ error: idem.code }, { status: idem.status });
  if (idem.action === "replay") return Response.json(idem.response, { status: idem.statusCode ?? 200 });

  const output = await runBusinessLogic(input);
  const committed = commitIdempotency({ store, key: request.headers.get("idempotency-key") ?? "", method: "POST", route: "/api/run", body: input, response: output });
  if (!committed.ok) return Response.json({ error: committed.code }, { status: committed.status });
  return Response.json(output, { status: 200 });
}
```

For production, replace `MemoryIdempotencyStore` with a durable implementation over SQLite, Redis, or your endpoint database. Keep the same record fields: hashed key, request fingerprint, route, method, status, expiry, stored response, and trace id.
