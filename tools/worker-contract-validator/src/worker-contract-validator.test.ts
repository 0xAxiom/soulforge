import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { inspectWorkerContract, validateWorkerContract, validateWorkerDispatchPayload } from "./index.js";

const REPO_ROOT = resolve(new URL("../../../", import.meta.url).pathname);

describe("worker-contract-validator", () => {
  it("extracts a dispatch-ready contract from the reference worker soul", () => {
    const result = validateWorkerContract({
      soulPath: resolve(REPO_ROOT, "souls/examples/role-specialist-soul.md"),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);

    expect(result.contract.dispatch_ready).toBe(true);
    expect(result.contract.soul_name).toBe("research-specialist");
    expect(result.contract.inputs.map((field) => field.name)).toContain("task_id");
    expect(result.contract.outputs.map((field) => field.name)).toContain("confidence");
    expect(result.contract.inputs.find((field) => field.name === "depth")?.type).toBe('"shallow" | "deep"');
    expect(result.contract.outputs.find((field) => field.name === "confidence")?.type).toBe('"high" | "medium" | "low"');
    expect(result.contract.issues).toEqual([]);
  });

  it("fails closed when a worker has no signature", () => {
    const contract = inspectWorkerContract(`---
name: loose-worker
version: 0.1.0
tags:
  - worker
---

# Identity

A worker without a typed dispatch contract.
`);

    expect(contract.dispatch_ready).toBe(false);
    expect(contract.issues.map((entry) => entry.code)).toContain("missing_signature");
    expect(contract.issues.map((entry) => entry.code)).toContain("missing_inputs");
    expect(contract.issues.map((entry) => entry.code)).toContain("missing_outputs");
  });

  it("requires task_id correlation for hierarchical workers", () => {
    const contract = inspectWorkerContract(`---
name: no-correlation
version: 0.1.0
tags:
  - hierarchical
---

# Signature

| Input | Type | Required | Description |
|---|---|---|---|
| topic | string | yes | Topic to research |

| Output | Type | Description |
|---|---|---|
| findings | string | Findings |
`);

    expect(contract.dispatch_ready).toBe(false);
    expect(contract.issues.map((entry) => entry.code)).toContain("missing_task_id_input");
    expect(contract.issues.map((entry) => entry.code)).toContain("missing_task_id_output");
  });

  it("detects duplicate field declarations", () => {
    const contract = inspectWorkerContract(`---
name: duplicate-worker
version: 0.1.0
---

# Signature

**Inputs**

| Field | Type | Required | Description |
|---|---|---|---|
| task_id | string | yes | First |
| task_id | string | yes | Duplicate |

**Outputs**

| Field | Type | Description |
|---|---|---|
| task_id | string | First |
| task_id | string | Duplicate |
`, "<memory>", { requireTaskId: true });

    expect(contract.dispatch_ready).toBe(false);
    expect(contract.issues.map((entry) => entry.code)).toContain("duplicate_input");
    expect(contract.issues.map((entry) => entry.code)).toContain("duplicate_output");
  });

  it("validates dispatch payloads against required inputs and simple declared types", () => {
    const result = validateWorkerContract({
      soulPath: resolve(REPO_ROOT, "souls/examples/role-specialist-soul.md"),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);

    const valid = validateWorkerDispatchPayload(result.contract, {
      task_id: "dispatch-1",
      topic: "x402 receipts",
      depth: "deep",
      output_format: "bullets",
    });
    expect(valid.passed).toBe(true);
    expect(valid.issues).toEqual([]);
    expect(valid.accepted_inputs).toEqual(expect.arrayContaining(["task_id", "topic", "depth"]));

    const invalid = validateWorkerDispatchPayload(result.contract, {
      task_id: 42,
      topic: "x402 receipts",
      depth: "medium",
      extra: "not declared",
    });
    expect(invalid.passed).toBe(false);
    expect(invalid.unknown_inputs).toEqual(["extra"]);
    expect(invalid.issues.map((entry) => entry.code)).toEqual(expect.arrayContaining(["type_mismatch", "unknown_input"]));
  });
});
