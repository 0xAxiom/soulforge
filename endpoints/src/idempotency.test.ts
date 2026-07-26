import { describe, expect, it } from "vitest";
import { checkIdempotency, commitIdempotency, MemoryIdempotencyStore } from "./idempotency.js";

const now = new Date("2026-07-25T14:00:00.000Z");
const later = new Date("2026-07-25T14:00:01.000Z");
const key = "agent-run-2026-07-25";
const request = { invoice_id: "inv_1", amount_usd: "0.005" };

describe("idempotency endpoint boundary", () => {
  it("reserves a first request and returns an observability-safe receipt", () => {
    const store = new MemoryIdempotencyStore();
    const result = checkIdempotency({
      headers: { "idempotency-key": key },
      method: "POST",
      route: "/api/charge",
      body: request,
      store,
      now,
      ttlMs: 60_000,
      traceId: "trace-idem-1",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.action).toBe("execute");
    expect(result.receipt).toMatchObject({
      provider: "idempotency",
      route: "/api/charge",
      method: "POST",
      status: "in_progress",
      action: "execute",
      checked_at: "2026-07-25T14:00:00.000Z",
      expires_at: "2026-07-25T14:01:00.000Z",
      trace_id: "trace-idem-1",
    });
    expect(JSON.stringify(result.receipt)).not.toContain(key);
  });

  it("replays a completed response for the same key and request fingerprint", () => {
    const store = new MemoryIdempotencyStore<{ ok: true; receipt_id: string }>();
    const first = checkIdempotency({ headers: { "idempotency-key": key }, method: "POST", route: "/api/charge", body: request, store, now });
    expect(first.ok && first.action).toBe("execute");

    const commit = commitIdempotency({
      store,
      key,
      method: "POST",
      route: "/api/charge",
      body: request,
      response: { ok: true, receipt_id: "rcpt_1" },
      statusCode: 201,
      now: later,
    });
    expect(commit.ok).toBe(true);

    const replay = checkIdempotency({ headers: { "idempotency-key": key }, method: "POST", route: "/api/charge", body: request, store, now: later });
    expect(replay.ok).toBe(true);
    if (!(replay.ok && replay.action === "replay")) throw new Error("expected replay action");
    expect(replay.response).toEqual({ ok: true, receipt_id: "rcpt_1" });
    expect(replay.statusCode).toBe(201);
  });

  it("fails closed for reused keys with different request bodies", () => {
    const store = new MemoryIdempotencyStore();
    expect(checkIdempotency({ headers: { "idempotency-key": key }, method: "POST", route: "/api/charge", body: request, store, now }).ok).toBe(true);

    const conflict = checkIdempotency({
      headers: { "idempotency-key": key },
      method: "POST",
      route: "/api/charge",
      body: { invoice_id: "inv_1", amount_usd: "0.006" },
      store,
      now: later,
    });

    expect(conflict).toMatchObject({ ok: false, code: "conflicting-request", status: 409 });
  });

  it("blocks duplicate in-flight execution before side effects run twice", () => {
    const store = new MemoryIdempotencyStore();
    expect(checkIdempotency({ headers: { "idempotency-key": key }, method: "POST", route: "/api/charge", body: request, store, now }).ok).toBe(true);

    const duplicate = checkIdempotency({ headers: { "idempotency-key": key }, method: "POST", route: "/api/charge", body: request, store, now: later });
    expect(duplicate).toMatchObject({ ok: false, code: "in-progress", status: 409 });
  });

  it("fails closed for missing, malformed, expired, and unreserved commits", () => {
    const store = new MemoryIdempotencyStore();
    expect(checkIdempotency({ headers: {}, method: "POST", route: "/api/charge", body: request, store, now })).toMatchObject({ ok: false, code: "missing-key" });
    expect(checkIdempotency({ headers: { "idempotency-key": "bad key" }, method: "POST", route: "/api/charge", body: request, store, now })).toMatchObject({ ok: false, code: "malformed-key" });
    expect(commitIdempotency({ store, key, method: "POST", route: "/api/charge", body: request, response: { ok: true }, now })).toMatchObject({ ok: false, code: "missing-record" });

    const expiringStore = new MemoryIdempotencyStore();
    expect(checkIdempotency({ headers: { "idempotency-key": key }, method: "POST", route: "/api/charge", body: request, store: expiringStore, now, ttlMs: 1 }).ok).toBe(true);
    const expired = checkIdempotency({ headers: { "idempotency-key": key }, method: "POST", route: "/api/charge", body: request, store: expiringStore, now: new Date(now.getTime() + 2) });
    expect(expired).toMatchObject({ ok: false, code: "expired-record", status: 409 });
  });
});
