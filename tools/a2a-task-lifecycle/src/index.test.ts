import { describe, expect, it } from "vitest";
import {
  A2A_TASK_STATES,
  planTaskTransition,
  validateArtifact,
} from "./index.js";

describe("a2a-task-lifecycle", () => {
  it("accepts valid forward and pause transitions", () => {
    expect(planTaskTransition("submitted", "working").valid).toBe(true);
    expect(planTaskTransition("working", "input-required").valid).toBe(true);
    expect(planTaskTransition("input-required", "working").valid).toBe(true);
    expect(planTaskTransition("working", "completed").valid).toBe(true);
  });

  it("rejects transitions out of terminal states", () => {
    const result = planTaskTransition("completed", "working");
    expect(result.valid).toBe(false);
    expect(result.code).toBe("TERMINAL_STATE");
  });

  it("rejects unknown states without throwing", () => {
    const result = planTaskTransition("working", "bogus");
    expect(result.valid).toBe(false);
    expect(result.code).toBe("UNKNOWN_STATE");
  });

  it("validates structured artifacts and reports missing parts", () => {
    expect(validateArtifact({ artifactId: "a", parts: [{ kind: "text", text: "ok" }] }).valid).toBe(true);
    const result = validateArtifact({ artifactId: "a", parts: [] });
    expect(result.valid).toBe(false);
    expect(result.issues[0]?.code).toBe("MISSING_PARTS");
  });

  it("exposes the protocol states as a stable tuple", () => {
    expect(A2A_TASK_STATES).toEqual([
      "submitted",
      "working",
      "input-required",
      "auth-required",
      "completed",
      "failed",
      "canceled",
      "rejected",
    ]);
  });
});
