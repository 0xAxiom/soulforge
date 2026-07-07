import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LongTermMemoryStore } from "./long-term.js";
import { executeSelfEditMemoryTool } from "./self-edit.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("executeSelfEditMemoryTool", () => {
  it("writes long-term memory through an explicit tool receipt", () => {
    const store = new LongTermMemoryStore(makeDbPath());

    const receipt = executeSelfEditMemoryTool(
      {
        action: "long_term_put",
        key: "preference:tone",
        value: { tone: "direct" },
        tags: ["profile", "preference"],
        reason: "User explicitly asked the agent to remember its preferred tone.",
        traceId: "trace-1",
        sessionId: "session-1",
        turnId: "turn-7"
      },
      { longTerm: store, now: () => new Date("2026-07-06T12:00:00.000Z") }
    );

    expect(receipt).toMatchObject({
      receipt_type: "self_edit_memory_receipt",
      action: "long_term_put",
      ok: true,
      key: "preference:tone",
      before: { existed: false, value: null },
      after: { existed: true, value: { tone: "direct" } },
      trace_id: "trace-1",
      written_at: "2026-07-06T12:00:00.000Z"
    });
    expect(store.get("preference:tone")?.value).toEqual({ tone: "direct" });
    store.close();
  });

  it("captures before and after values when updating a memory", () => {
    const store = new LongTermMemoryStore(makeDbPath());
    store.put({ key: "commitment:demo", value: { status: "open" }, tags: ["commitment"] });

    const receipt = executeSelfEditMemoryTool(
      {
        action: "long_term_put",
        key: "commitment:demo",
        value: { status: "done" },
        tags: ["commitment"],
        reason: "The commitment was completed and needs an auditable update."
      },
      { longTerm: store }
    );

    expect(receipt.before).toEqual({ existed: true, value: { status: "open" } });
    expect(receipt.after).toEqual({ existed: true, value: { status: "done" } });
    expect(store.list()).toHaveLength(1);
    store.close();
  });

  it("deletes memory with a replayable receipt", () => {
    const store = new LongTermMemoryStore(makeDbPath());
    const entry = store.put({ key: "temporary:note", value: "stale", tags: ["temporary"] });

    const receipt = executeSelfEditMemoryTool(
      {
        action: "long_term_delete",
        key: "temporary:note",
        reason: "The temporary note has expired and should not be recalled."
      },
      { longTerm: store }
    );

    expect(receipt.ok).toBe(true);
    expect(receipt.memory_id).toBe(entry.id);
    expect(receipt.before).toEqual({ existed: true, value: "stale" });
    expect(receipt.after).toEqual({ existed: false, value: null });
    expect(store.get("temporary:note")).toBeNull();
    store.close();
  });

  it("fails closed when namespace or key policy is violated", () => {
    const store = new LongTermMemoryStore(makeDbPath());

    expect(() =>
      executeSelfEditMemoryTool(
        {
          action: "long_term_put",
          namespace: "private",
          key: "preference:tone",
          value: "terse",
          reason: "Attempt to write outside the permitted namespace."
        },
        { longTerm: store, policy: { allowedNamespaces: ["default"], allowedKeyPrefixes: ["preference:"] } }
      )
    ).toThrow(/namespace/);

    expect(store.list({ namespace: "private" })).toHaveLength(0);
    store.close();
  });

  it("warns when policy-required tags are missing without hiding the write", () => {
    const store = new LongTermMemoryStore(makeDbPath());

    const receipt = executeSelfEditMemoryTool(
      {
        action: "long_term_put",
        key: "preference:timezone",
        value: "America/Los_Angeles",
        tags: ["preference"],
        reason: "The user gave a durable timezone preference."
      },
      { longTerm: store, policy: { requiredTags: ["profile"] } }
    );

    expect(receipt.ok).toBe(true);
    expect(receipt.policy_warnings).toEqual(["missing-required-tag:profile"]);
    store.close();
  });
});

function makeDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "soulforge-self-edit-"));
  tempDirs.push(dir);
  return join(dir, "memory.sqlite");
}
