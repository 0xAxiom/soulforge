import { describe, it, expect } from "vitest";
import type { JsonObject } from "./index.js";
import {
  runFanout,
  summarizeFanout,
  validateTasks,
  validateContextIsolation,
  assertContextIsolation,
  FanoutValidationError,
  type SpecialistTask,
} from "./index.js";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeTask(
  name: string,
  result: JsonObject,
  delayMs = 0
): SpecialistTask {
  return {
    name,
    briefing: { task: name },
    run: async () => {
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      return result;
    },
  };
}

function makeErrorTask(name: string, message: string, delayMs = 0): SpecialistTask {
  return {
    name,
    briefing: { task: name },
    run: async () => {
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      throw new Error(message);
    },
  };
}

// ─── validateTasks ────────────────────────────────────────────────────────────

describe("validateTasks", () => {
  it("throws on empty task list", () => {
    expect(() => { validateTasks([]); }).toThrow(FanoutValidationError);
  });

  it("throws on empty specialist name", () => {
    expect(() => {
      validateTasks([{ name: "", briefing: {}, run: () => Promise.resolve({}) }]);
    }).toThrow(FanoutValidationError);
  });

  it("throws on duplicate specialist names", () => {
    expect(() => {
      validateTasks([makeTask("alpha", {}), makeTask("alpha", {})]);
    }).toThrow(FanoutValidationError);
  });

  it("throws when run is not a function", () => {
    const invalidRun = "not-a-function" as unknown as () => Promise<JsonObject>;
    expect(() => {
      validateTasks([{ name: "x", briefing: {}, run: invalidRun }]);
    }).toThrow(FanoutValidationError);
  });

  it("passes for a valid task list", () => {
    expect(() => {
      validateTasks([makeTask("alpha", {}), makeTask("beta", {})]);
    }).not.toThrow();
  });
});

// ─── context isolation ────────────────────────────────────────────────────────

describe("validateContextIsolation", () => {
  it("passes minimal JSON object briefings", () => {
    const report = validateContextIsolation([
      { name: "security", briefing: { goal: "review auth", facts: ["OAuth only"] } },
    ]);
    expect(report.passed).toBe(true);
    expect(report.checked).toEqual(["security"]);
    expect(report.issues).toEqual([]);
  });

  it("flags raw parent-history keys at nested paths", () => {
    const report = validateContextIsolation([
      {
        name: "analyst",
        briefing: {
          goal: "summarize",
          context: { transcript: [{ role: "user", content: "full chat" }] },
        },
      },
    ]);
    expect(report.passed).toBe(false);
    expect(report.issues[0]?.code).toBe("forbidden_history_key");
    expect(report.issues[0]?.path).toBe("briefing.context.transcript");
  });

  it("supports caller-provided forbidden keys", () => {
    const report = validateContextIsolation(
      [{ name: "billing", briefing: { goal: "audit", secret_notes: "do not pass" } }],
      { forbidden_keys: ["secret_notes"] }
    );
    expect(report.passed).toBe(false);
    expect(report.issues[0]?.path).toBe("briefing.secret_notes");
  });

  it("throws before dispatch when runFanout enforces isolation", async () => {
    let ran = false;
    const task: SpecialistTask = {
      name: "leaky",
      briefing: { messages: ["raw conversation"] },
      run: () => {
        ran = true;
        return Promise.resolve({});
      },
    };
    await expect(runFanout([task], { enforce_context_isolation: true })).rejects.toThrow(FanoutValidationError);
    expect(ran).toBe(false);
  });

  it("assertContextIsolation rejects empty briefings when required", () => {
    expect(() =>
      { assertContextIsolation([{ name: "empty", briefing: {} }], { require_non_empty: true }); }
    ).toThrow(FanoutValidationError);
  });
});

// ─── runFanout — success cases ────────────────────────────────────────────────

describe("runFanout — all succeed", () => {
  it("runs a single specialist and returns ok status", async () => {
    const result = await runFanout([makeTask("alpha", { x: 1 })]);
    expect(result.status).toBe("completed");
    expect(result.succeeded).toEqual(["alpha"]);
    expect(result.failed).toEqual([]);
    expect(result.aborted_by).toBeNull();
    expect(result.results["alpha"]?.status).toBe("ok");
    if (result.results["alpha"]?.status === "ok") {
      expect(result.results["alpha"].result).toEqual({ x: 1 });
    }
  });

  it("runs multiple specialists in parallel and collects all results", async () => {
    const tasks = [
      makeTask("alpha", { label: "a" }, 20),
      makeTask("beta", { label: "b" }, 10),
      makeTask("gamma", { label: "c" }, 5),
    ];
    const result = await runFanout(tasks);
    expect(result.status).toBe("completed");
    expect([...result.succeeded].sort()).toEqual(["alpha", "beta", "gamma"]);
    expect(result.failed).toEqual([]);
    expect(result.dispatched).toEqual(["alpha", "beta", "gamma"]);
  });

  it("preserves dispatch order in dispatched array", async () => {
    const tasks = [makeTask("z", {}), makeTask("a", {}), makeTask("m", {})];
    const result = await runFanout(tasks);
    expect(result.dispatched).toEqual(["z", "a", "m"]);
  });

  it("records wall_time_ms per specialist", async () => {
    const result = await runFanout([makeTask("alpha", {}, 10)]);
    const r = result.results["alpha"];
    expect(r).toBeDefined();
    expect(r?.wall_time_ms).toBeGreaterThanOrEqual(0);
  });

  it("records total_wall_time_ms", async () => {
    const result = await runFanout([makeTask("a", {}), makeTask("b", {})]);
    expect(result.total_wall_time_ms).toBeGreaterThanOrEqual(0);
  });
});

describe("summarizeFanout", () => {
  it("returns an agent-readable completion summary with the slowest specialist", async () => {
    const result = await runFanout([
      makeTask("fast", { ok: true }),
      makeTask("slow", { ok: true }, 10),
      makeErrorTask("broken", "boom"),
    ]);

    expect(summarizeFanout(result)).toEqual({
      status: "failed",
      total: 3,
      succeeded: 2,
      failed: 1,
      failure_names: ["broken"],
      slowest_specialist: "slow",
    });
  });
});

// ─── runFanout — error cases ──────────────────────────────────────────────────

describe("runFanout — specialist errors", () => {
  it("captures error from a failing specialist without throwing", async () => {
    const result = await runFanout([makeErrorTask("alpha", "something broke")]);
    expect(result.status).toBe("failed");
    expect(result.failed).toEqual(["alpha"]);
    expect(result.succeeded).toEqual([]);
    const r = result.results["alpha"];
    expect(r?.status).toBe("error");
    if (r?.status === "error") {
      expect(r.error).toBe("something broke");
      expect(r.error_type).toBe("Error");
    }
  });

  it("sets aborted_by to the first failing specialist when abort_on_error is true", async () => {
    const tasks = [
      makeTask("alpha", {}),
      makeErrorTask("beta", "fail"),
      makeErrorTask("gamma", "also fail"),
    ];
    const result = await runFanout(tasks, { abort_on_error: true });
    expect(result.status).toBe("failed");
    // beta is first in dispatch order to fail
    expect(result.aborted_by).toBe("beta");
  });

  it("still collects results from successful specialists when one fails", async () => {
    const tasks = [
      makeTask("alpha", { ok: true }),
      makeErrorTask("beta", "boom"),
    ];
    const result = await runFanout(tasks);
    expect(result.succeeded).toContain("alpha");
    expect(result.failed).toContain("beta");
    const a = result.results["alpha"];
    expect(a?.status).toBe("ok");
  });

  it("sets aborted_by to null when abort_on_error is false", async () => {
    const tasks = [makeErrorTask("alpha", "fail")];
    const result = await runFanout(tasks, { abort_on_error: false });
    expect(result.status).toBe("failed");
    expect(result.aborted_by).toBeNull();
  });

  it("handles non-Error throws by capturing string representation", async () => {
    const task: SpecialistTask = {
      name: "alpha",
      briefing: {},
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      run: () => Promise.reject("string error"),
    };
    const result = await runFanout([task]);
    const r = result.results["alpha"];
    expect(r?.status).toBe("error");
    if (r?.status === "error") {
      expect(r.error_type).toBe("UnknownError");
    }
  });
});

// ─── runFanout — validation passthrough ───────────────────────────────────────

describe("runFanout — validation", () => {
  it("throws FanoutValidationError for empty task array", async () => {
    await expect(runFanout([])).rejects.toThrow(FanoutValidationError);
  });

  it("throws FanoutValidationError for duplicate names", async () => {
    await expect(
      runFanout([makeTask("x", {}), makeTask("x", {})])
    ).rejects.toThrow(FanoutValidationError);
  });
});
