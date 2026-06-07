import { describe, it, expect } from "vitest";
import type { JsonObject } from "./index.js";
import {
  runFanout,
  validateTasks,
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
    expect(() => validateTasks([])).toThrow(FanoutValidationError);
  });

  it("throws on empty specialist name", () => {
    expect(() =>
      validateTasks([{ name: "", briefing: {}, run: async () => ({}) }])
    ).toThrow(FanoutValidationError);
  });

  it("throws on duplicate specialist names", () => {
    expect(() =>
      validateTasks([makeTask("alpha", {}), makeTask("alpha", {})])
    ).toThrow(FanoutValidationError);
  });

  it("throws when run is not a function", () => {
    expect(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      validateTasks([{ name: "x", briefing: {}, run: "not-a-function" as any }])
    ).toThrow(FanoutValidationError);
  });

  it("passes for a valid task list", () => {
    expect(() =>
      validateTasks([makeTask("alpha", {}), makeTask("beta", {})])
    ).not.toThrow();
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
      run: async () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw "string error";
      },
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
