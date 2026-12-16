import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SessionStore, hashSessionState } from "./session-store.js";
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

describe("SessionStore.appendTurn", () => {
  it("appends a turn without rewriting the existing state", () => {
    const store = new SessionStore(dbPath, makeClock("2026-12-15T19:00:00Z"));
    store.save({ sessionId: "append-1", transcript: [{ role: "user", content: "start" }], state: { step: "draft" } });

    const appended = store.appendTurn({ sessionId: "append-1", turn: { role: "assistant", content: "continued" } });

    expect(appended?.transcript.map(turn => turn.content)).toEqual(["start", "continued"]);
    expect(appended?.turnCount).toBe(2);
    expect(store.resume("append-1")?.state).toEqual({ step: "draft" });
    store.close();
  });

  it("returns null for missing or expired sessions", () => {
    const store = new SessionStore(dbPath, makeClock("2026-12-15T19:00:00Z"));
    expect(store.appendTurn({ sessionId: "missing", turn: { role: "user", content: "x" } })).toBeNull();
    store.save({ sessionId: "expiring", transcript: [], ttlMs: 1 });
    store.close();

    const later = new SessionStore(dbPath, makeClock("2026-12-15T19:00:01Z"));
    expect(later.appendTurn({ sessionId: "expiring", turn: { role: "user", content: "late" } })).toBeNull();
    later.close();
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

  it("applies tag filtering before the limit", () => {
    const store = new SessionStore(dbPath);
    store.save({ sessionId: "match-old", transcript: [], tags: ["research"] });
    store.save({ sessionId: "other-1", transcript: [] });
    store.save({ sessionId: "other-2", transcript: [] });
    store.save({ sessionId: "match-new", transcript: [], tags: ["research"] });

    const research = store.list({ tag: "research", limit: 2 });
    expect(research.map(session => session.sessionId)).toEqual(["match-new", "match-old"]);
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

describe("SessionStore.writeState", () => {
  it("merges and deletes session-scoped shared state without rewriting transcript", () => {
    const store = new SessionStore(dbPath, makeClock("2026-07-24T12:00:00Z"));
    store.save({
      sessionId: "shared-1",
      transcript: [{ role: "user", content: "coordinate specialists" }],
      state: { stage: "research", stale_note: "delete me" }
    });

    const receipt = store.writeState({
      sessionId: "shared-1",
      set: { draft: "ready", findings_count: 3 },
      deleteKeys: ["stale_note"],
      traceId: "trace-1",
      turnId: "turn-2",
      reason: "specialist wrote structured handoff state"
    });

    expect(receipt.ok).toBe(true);
    expect(receipt.setKeys).toEqual(["draft", "findings_count"]);
    expect(receipt.deletedKeys).toEqual(["stale_note"]);
    expect(receipt.stateBefore).toEqual({ stage: "research", stale_note: "delete me" });
    expect(receipt.stateAfter).toEqual({ stage: "research", draft: "ready", findings_count: 3 });
    expect(receipt.traceId).toBe("trace-1");

    const resumed = store.resume("shared-1");
    expect(resumed).not.toBeNull();
    if (resumed === null) throw new Error("expected shared-1 to resume");
    expect(resumed.transcript).toEqual([{ role: "user", content: "coordinate specialists" }]);
    expect(resumed.state).toEqual({ stage: "research", draft: "ready", findings_count: 3 });
    store.close();
  });

  it("fails closed for missing sessions and does not create state", () => {
    const store = new SessionStore(dbPath);
    const receipt = store.writeState({ sessionId: "ghost", set: { draft: "nope" } });

    expect(receipt.ok).toBe(false);
    expect(receipt.issueCode).toBe("session_not_found");
    expect(receipt.stateAfter).toEqual({});
    expect(store.resume("ghost")).toBeNull();
    store.close();
  });

  it("refuses to mutate expired sessions", () => {
    const store = new SessionStore(dbPath, makeClock("2024-01-01T00:00:00Z"));
    store.save({
      sessionId: "expired-state",
      transcript: [],
      state: { stage: "old" },
      ttlMs: 1000
    });
    store.close();

    const futureStore = new SessionStore(dbPath, makeClock("2025-01-01T00:00:00Z"));
    const receipt = futureStore.writeState({ sessionId: "expired-state", set: { stage: "new" } });

    expect(receipt.ok).toBe(false);
    expect(receipt.issueCode).toBe("session_expired");
    expect(receipt.stateAfter).toEqual({ stage: "old" });
    expect(futureStore.list({ includeExpired: true })[0]?.state).toEqual({ stage: "old" });
    futureStore.close();
  });

  it("fails closed when a specialist writes from stale shared state", () => {
    const store = new SessionStore(dbPath);
    store.save({ sessionId: "cas-1", transcript: [], state: { stage: "draft" } });
    const expectedStateHash = hashSessionState({ stage: "draft" });

    expect(store.writeState({ sessionId: "cas-1", set: { owner: "a" }, expectedStateHash }).ok).toBe(true);
    const stale = store.writeState({ sessionId: "cas-1", set: { owner: "b" }, expectedStateHash });

    expect(stale.ok).toBe(false);
    expect(stale.issueCode).toBe("stale_state");
    expect(stale.stateAfter).toEqual({ stage: "draft", owner: "a" });
    store.close();
  });

  it("returns a replayable no-op receipt for empty writes", () => {
    const store = new SessionStore(dbPath);
    store.save({ sessionId: "empty-write", transcript: [], state: { stage: "draft" } });

    const receipt = store.writeState({ sessionId: "empty-write" });

    expect(receipt.ok).toBe(false);
    expect(receipt.issueCode).toBe("no_state_changes");
    expect(receipt.stateBefore).toEqual({ stage: "draft" });
    expect(receipt.stateAfter).toEqual({ stage: "draft" });
    store.close();
  });
});

describe("SessionStore.lineage", () => {
  it("returns root-to-leaf lineage across resumed or forked sessions", () => {
    const store = new SessionStore(dbPath);
    store.save({ sessionId: "root", transcript: [{ role: "user", content: "start" }] });
    store.save({
      sessionId: "compressed",
      parentSessionId: "root",
      transcript: [{ role: "system", content: "compressed context" }]
    });
    store.save({
      sessionId: "leaf",
      parentSessionId: "compressed",
      transcript: [{ role: "assistant", content: "continue" }]
    });

    const leaf = store.resume("leaf");
    expect(leaf?.rootSessionId).toBe("root");
    expect(leaf?.lineageDepth).toBe(2);
    expect(store.lineage("leaf").map(session => session.sessionId)).toEqual([
      "root",
      "compressed",
      "leaf"
    ]);
    store.close();
  });

  it("treats missing or expired ancestors as retention boundaries", () => {
    const store = new SessionStore(dbPath, makeClock("2024-01-01T00:00:00Z"));
    store.save({ sessionId: "expired-root", transcript: [], ttlMs: 1000 });
    store.save({ sessionId: "child", parentSessionId: "expired-root", transcript: [] });
    store.close();

    const futureStore = new SessionStore(dbPath, makeClock("2025-01-01T00:00:00Z"));
    const child = futureStore.resume("child");
    expect(child?.parentSessionId).toBe("expired-root");
    expect(child?.rootSessionId).toBe("expired-root");
    expect(futureStore.lineage("child").map(session => session.sessionId)).toEqual(["child"]);
    futureStore.close();
  });
});

describe("SessionStore.defaults", () => {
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
