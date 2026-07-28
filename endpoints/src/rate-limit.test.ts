import { describe, expect, it } from "vitest";
import { MemoryRateLimitStore, checkRateLimit } from "./rate-limit.js";

describe("endpoint rate-limit boundary", () => {
  it("allows requests until the fixed-window limit and then returns 429-shaped failure", () => {
    const store = new MemoryRateLimitStore();
    const base = {
      store,
      route: "/api/run",
      limit: 2,
      windowMs: 60_000,
      subjectId: "agent:alpha",
      now: new Date("2026-07-27T12:00:00.000Z"),
    };

    const first = checkRateLimit(base);
    const second = checkRateLimit(base);
    const third = checkRateLimit(base);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(third.ok).toBe(false);
    if (third.ok) throw new Error("expected limit failure");
    expect(third.code).toBe("limited");
    expect(third.status).toBe(429);
    expect(third.headers?.["RateLimit-Remaining"]).toBe("0");
    expect(third.receipt?.allowed).toBe(false);
    expect(third.receipt?.subject_id).toBe("agent:alpha");
    expect(third.receipt?.subject_sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("resets after the configured window", () => {
    const store = new MemoryRateLimitStore();
    const first = checkRateLimit({
      store,
      route: "/api/run",
      limit: 1,
      windowMs: 1_000,
      subjectId: "agent:alpha",
      now: new Date("2026-07-27T12:00:00.000Z"),
    });
    const reset = checkRateLimit({
      store,
      route: "/api/run",
      limit: 1,
      windowMs: 1_000,
      subjectId: "agent:alpha",
      now: new Date("2026-07-27T12:00:01.001Z"),
    });

    expect(first.ok).toBe(true);
    expect(reset.ok).toBe(true);
    if (!reset.ok) throw new Error(reset.message);
    expect(reset.receipt.remaining).toBe(0);
  });

  it("keeps route and subject buckets separate", () => {
    const store = new MemoryRateLimitStore();
    const now = new Date("2026-07-27T12:00:00.000Z");

    expect(checkRateLimit({ store, route: "/api/a", limit: 1, windowMs: 60_000, subjectId: "agent:alpha", now }).ok).toBe(true);
    expect(checkRateLimit({ store, route: "/api/a", limit: 1, windowMs: 60_000, subjectId: "agent:alpha", now }).ok).toBe(false);
    expect(checkRateLimit({ store, route: "/api/b", limit: 1, windowMs: 60_000, subjectId: "agent:alpha", now }).ok).toBe(true);
    expect(checkRateLimit({ store, route: "/api/a", limit: 1, windowMs: 60_000, subjectId: "agent:beta", now }).ok).toBe(true);
  });

  it("fails closed when subject identity is required but absent", () => {
    const result = checkRateLimit({
      store: new MemoryRateLimitStore(),
      route: "/api/paid",
      limit: 10,
      windowMs: 60_000,
      requireSubject: true,
      ip: "",
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected missing subject failure");
    expect(result.code).toBe("missing-subject");
    expect(result.status).toBe(401);
  });

  it("falls back to an IP bucket for anonymous free routes", () => {
    const result = checkRateLimit({
      store: new MemoryRateLimitStore(),
      route: "/api/free",
      limit: 10,
      windowMs: 60_000,
      ip: "203.0.113.5",
      now: new Date("2026-07-27T12:00:00.000Z"),
      traceId: "trace-1",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.receipt.subject_id).toBe("ip:203.0.113.5");
    expect(result.receipt.trace_id).toBe("trace-1");
  });
});
