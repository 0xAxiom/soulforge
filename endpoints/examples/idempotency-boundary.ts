import { checkIdempotency, commitIdempotency, MemoryIdempotencyStore } from "../src/index.js";

const store = new MemoryIdempotencyStore<{ ok: true; receipt_id: string }>();
const key = "demo-run-2026-07-25";
const request = { account: "agent:buyer", units: 2 };

const first = checkIdempotency({
  headers: { "idempotency-key": key },
  method: "POST",
  route: "/api/paid-tool",
  body: request,
  store,
  now: new Date("2026-07-25T14:00:00.000Z"),
  ttlMs: 86_400_000,
  traceId: "trace-idem-demo",
});

if (!first.ok || first.action !== "execute") {
  throw new Error("expected first request to reserve execution");
}

const committed = commitIdempotency({
  store,
  key,
  method: "POST",
  route: "/api/paid-tool",
  body: request,
  response: { ok: true, receipt_id: "rcpt_demo_1" },
  statusCode: 201,
  now: new Date("2026-07-25T14:00:01.000Z"),
});

if (!committed.ok) throw new Error(committed.message);

const replay = checkIdempotency({
  headers: { "idempotency-key": key },
  method: "POST",
  route: "/api/paid-tool",
  body: request,
  store,
  now: new Date("2026-07-25T14:00:02.000Z"),
});

console.log(JSON.stringify({
  first_action: first.action,
  commit_action: committed.receipt.action,
  replay: replay.ok ? { action: replay.action, status_code: replay.statusCode, response: replay.response } : replay,
  safe_receipt: first.receipt,
}, null, 2));
