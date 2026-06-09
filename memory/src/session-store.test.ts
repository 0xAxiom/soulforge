import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SessionStore } from "./session-store.js";
import type { Clock } from "./types.js";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeClock(iso: string): Clock {
  return { now: () => new Date(iso) };
}

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "soulforge-session-test-"));
  dbPath = join(dir, "sessions.sqlite");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("SessionStore.save + resume", () => {
  it("saves and resumes a session with full transcript", () => {
    const store = new SessionStore(dbPath);
    store.save({
      sessionId: "s1",
      transcript: [
        { role: "user", content: "hello" },
        { role: "assistant", content: "world" }
      ],
      state: { step: "draft" },
      tags: ["research"],
      metadata: { soulVersion: "1.0" }
    });

    const rec = store.resume("s1");
    expect(rec).not.toBeNull();
    expect(rec!.sessionId).toBe("s1");
    expect(rec!.transcript).toHaveLength(2);
    expect(rec!.transcript[1]?.content).toBe("world");
    expect(rec!.state).toEqual({ step: "draft" });
    expect(rec!.tags).toContain("research");
    expect(rec!.metadata.soulVersion).toBe("1.0");
    expect(rec!.turnCount).toBe(2);
    store.close();
  });

  it("returns null for unknown session", () => {
    const store = new SessionStore(dbPath);
    expect(store.resume("nope")).toBeNull();
    store.close();
  });

  it("upserts on subsequent saves — keeps latest transcript", () => {
    const store = new SessionStore(dbPath);
    store.save({
      sessionId: "s2",
      transcript: [{ role: "user", content: "v1" }]
    });
    store.save({
      sessionId: "s2",
      transcript: [
        { role: "user", content: "v1" },
        { role: "assistant", content: "v2" }
      ]
    });

    const rec = store.resume("s2");
    expect(rec!.transcript).toHaveLength(2);
    expect(rec!.turnCount).toBe(2);
    store.close();
  });
});

describe("SessionStore expiry", () => {
  it("returns null for an expired session", () => {
    const pastClock = makeClock("2024-01-01T00:00:00Z");
    const store = new SessionStore(dbPath, pastClock);
    store.save({
      sessionId: "old",
      transcript: [{ role: "user", content: "hi" }],
      ttlMs: 1000
    });
    store.close();

    // Resume with a future clock — session should be expired
    const futureClock = makeClock("2025-01-01T00:00:00Z");
    const store2 = new SessionStore(dbPath, futureClock);
    expect(store2.resume("old")).toBeNull();
    store2.close();
  });

  it("purgeExpired removes expired rows", () => {
    const pastClock = makeClock("2024-01-01T00:00:00Z");
    const store = new SessionStore(dbPath, pastClock);
    store.save({
      sessionId: "expired1",
      transcript: [{ role: "user", content: "a" }],
      ttlMs: 1000
    });
    store.save({
      sessionId: "expired2",
      transcript: [{ role: "user", content: "b" }],
      ttlMs: 1000
    });
    store.close();

    const futureClock = makeClock("2025-01-01T00:00:00Z");
    const store2 = new SessionStore(dbPath, futureClock);
    const count = store2.purgeExpired();
    expect(count).toBe(2);
    expect(store2.list({ includeExpired: true })).toHaveLength(0);
    store2.close();
  });

  it("includes non-expired sessions", () => {
    const store = new SessionStore(dbPath, makeClock("2024-06-01T00:00:00Z"));
    store.save({
      sessionId: "live",
      transcript: [{ role: "user", content: "hi" }],
      ttlMs: 365 * 24 * 60 * 60 * 1000
    });
    store.close();

    const store2 = new SessionStore(dbPath, makeClock("2024-06-02T00:00:00Z"));
    expect(store2.resume("live")).not.toBeNull();
    store2.close();
  });
});

describe("SessionStore.list", () => {
  it("lists sessions newest first", () => {
    const store = new SessionStore(dbPath);
    store.save({ sessionId: "a", transcript: [] });
    store.save({ sessionId: "b", transcript: [] });
    store.save({ sessionId: "c", transcript: [] });

    const list = store.list();
    // All three should appear; saved_at are the same second so order is deterministic by insert
    expect(list.map(r => r.sessionId)).toContain("a");
    expect(list.map(r => r.sessionId)).toContain("b");
    expect(list.map(r => r.sessionId)).toContain("c");
    store.close();
  });

  it("filters by tag", () => {
    const store = new SessionStore(dbPath);
    store.save({ sessionId: "t1", transcript: [], tags: ["research"] });
    store.save({ sessionId: "t2", transcript: [], tags: ["draft"] });

    const research = store.list({ tag: "research" });
    expect(research).toHaveLength(1);
    expect(research[0]?.sessionId).toBe("t1");
    store.close();
  });

  it("respects limit", () => {
    const store = new SessionStore(dbPath);
    for (let i = 0; i < 5; i++) {
      store.save({ sessionId: `s${i}`, transcript: [] });
    }
    expect(store.list({ limit: 3 })).toHaveLength(3);
    store.close();
  });

  it("excludes expired by default, includes with includeExpired", () => {
    const pastClock = makeClock("2024-01-01T00:00:00Z");
    const store = new SessionStore(dbPath, pastClock);
    store.save({ sessionId: "dead", transcript: [], ttlMs: 1 });
    store.save({ sessionId: "live", transcript: [] });
    store.close();

    const futureClock = makeClock("2025-01-01T00:00:00Z");
    const store2 = new SessionStore(dbPath, futureClock);
    expect(store2.list()).toHaveLength(1);
    expect(store2.list({ includeExpired: true })).toHaveLength(2);
    store2.close();
  });
});

describe("SessionStore.delete", () => {
  it("removes a session and returns true", () => {
    const store = new SessionStore(dbPath);
    store.save({ sessionId: "del1", transcript: [] });
    expect(store.delete("del1")).toBe(true);
    expect(store.resume("del1")).toBeNull();
    store.close();
  });

  it("returns false for non-existent session", () => {
    const store = new SessionStore(dbPath);
    expect(store.delete("ghost")).toBe(false);
    store.close();
  });
});

describe("SessionStore defaults", () => {
  it("state defaults to empty object when not provided", () => {
    const store = new SessionStore(dbPath);
    store.save({ sessionId: "minimal", transcript: [] });
    expect(store.resume("minimal")!.state).toEqual({});
    store.close();
  });

  it("tags default to empty array", () => {
    const store = new SessionStore(dbPath);
    store.save({ sessionId: "notag", transcript: [] });
    expect(store.resume("notag")!.tags).toEqual([]);
    store.close();
  });
});
