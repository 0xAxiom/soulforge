import { describe, expect, it } from "vitest";
import {
  parseSoulStateSchema,
  validateSoulStateSnapshot,
  validateStateSnapshot,
  validateStateWritePatch,
  type StateSchemaDeclaration
} from "./state-schema.js";

const SOUL_WITH_STATE_SCHEMA = `---
name: research-pipeline
version: 0.1.0
state_schema:
  research_findings: string[]
  draft: string
  fact_check_report?: "{ passed: boolean, issues: string[] }"
  retry_count: number
---
# Research Pipeline
`;

describe("parseSoulStateSchema", () => {
  it("returns null when no frontmatter exists", () => {
    expect(parseSoulStateSchema("# Plain markdown")).toBeNull();
  });

  it("parses required, optional, array, and object-shape declarations", () => {
    const schema = parseSoulStateSchema(SOUL_WITH_STATE_SCHEMA) as StateSchemaDeclaration;

    expect(schema.fields).toEqual([
      { key: "research_findings", type: "string[]", optional: false },
      { key: "draft", type: "string", optional: false },
      { key: "fact_check_report", type: "{ passed: boolean, issues: string[] }", optional: true },
      { key: "retry_count", type: "number", optional: false }
    ]);
  });

  it("stops parsing when the next top-level frontmatter key begins", () => {
    const schema = parseSoulStateSchema(`---
name: test
state_schema:
  stage: string
refuses:
  - bad input
---
`) as StateSchemaDeclaration;

    expect(schema.fields).toHaveLength(1);
    expect(schema.fields[0]?.key).toBe("stage");
  });
});

describe("validateStateSnapshot", () => {
  const schema = parseSoulStateSchema(SOUL_WITH_STATE_SCHEMA) as StateSchemaDeclaration;

  it("accepts a state snapshot that satisfies the soul contract", () => {
    const report = validateStateSnapshot(schema, {
      research_findings: ["x402 requires a paid response boundary"],
      draft: "Use x402 before tool execution.",
      fact_check_report: { passed: true, issues: [] },
      retry_count: 1
    });

    expect(report.ok).toBe(true);
    expect(report.issue_count).toBe(0);
  });

  it("flags missing required keys but allows missing optional keys", () => {
    const report = validateStateSnapshot(schema, {
      research_findings: ["fact"],
      retry_count: 0
    });

    expect(report.ok).toBe(false);
    expect(report.issues).toContainEqual({
      code: "missing_required_key",
      key: "draft",
      expected: "string",
      actual: "missing",
      message: "Missing required state key 'draft' (string)."
    });
    expect(report.issues.some((issue) => issue.key === "fact_check_report")).toBe(false);
  });

  it("flags primitive, array item, and object-field type mismatches", () => {
    const report = validateStateSnapshot(schema, {
      research_findings: ["good", 42],
      draft: "ok",
      fact_check_report: { passed: "yes", issues: [] },
      retry_count: Number.POSITIVE_INFINITY
    });

    expect(report.ok).toBe(false);
    expect(report.issues.map((issue) => [issue.code, issue.key])).toEqual([
      ["invalid_type", "research_findings"],
      ["invalid_type", "fact_check_report"],
      ["invalid_type", "retry_count"]
    ]);
  });

  it("can fail closed on unknown state keys", () => {
    const report = validateStateSnapshot(
      schema,
      {
        research_findings: ["fact"],
        draft: "draft",
        retry_count: 0,
        hidden_runtime_state: true
      },
      { allowUnknownKeys: false }
    );

    expect(report.ok).toBe(false);
    expect(report.issues).toContainEqual({
      code: "unknown_key",
      key: "hidden_runtime_state",
      message: "State key 'hidden_runtime_state' is not declared in state_schema."
    });
  });

  it("validates unions and literal values", () => {
    const unionSchema: StateSchemaDeclaration = {
      fields: [
        { key: "status", type: "'blocked' | 'ready'", optional: false },
        { key: "payload", type: "string | null", optional: false }
      ]
    };

    expect(validateStateSnapshot(unionSchema, { status: "ready", payload: null }).ok).toBe(true);
    expect(validateStateSnapshot(unionSchema, { status: "done", payload: 3 }).issues).toHaveLength(2);
  });

  it("surfaces unsupported TypeScript type strings as contract issues", () => {
    const report = validateStateSnapshot(
      { fields: [{ key: "handoff", type: "HandoffRecord", optional: false }] },
      { handoff: { ok: true } }
    );

    expect(report.ok).toBe(false);
    expect(report.issues[0]?.code).toBe("unsupported_type");
  });

  it("validates state write patches before session mutation", () => {
    const report = validateStateWritePatch(schema, {
      set: {
        research_findings: ["typed state patches are checked before write"],
        retry_count: 2
      },
      deleteKeys: ["fact_check_report"]
    });

    expect(report.ok).toBe(true);
    expect(report.checked_key_count).toBe(3);
  });

  it("fails closed for invalid patch values, required deletes, and unknown keys", () => {
    const report = validateStateWritePatch(
      schema,
      {
        set: {
          retry_count: "two",
          hidden_runtime_state: true
        },
        deleteKeys: ["draft", "untracked"]
      },
      { allowUnknownKeys: false }
    );

    expect(report.ok).toBe(false);
    expect(report.issues.map((issue) => [issue.code, issue.key])).toEqual([
      ["invalid_type", "retry_count"],
      ["unknown_key", "hidden_runtime_state"],
      ["delete_required_key", "draft"],
      ["unknown_key", "untracked"]
    ]);
  });
});

describe("validateSoulStateSnapshot", () => {
  it("parses and validates in one call", () => {
    const report = validateSoulStateSnapshot(SOUL_WITH_STATE_SCHEMA, {
      research_findings: [],
      draft: "empty draft",
      retry_count: 0
    });

    expect(report?.ok).toBe(true);
  });

  it("returns null for souls that do not declare typed state", () => {
    expect(validateSoulStateSnapshot("---\nname: no-state\n---\n", {})).toBeNull();
  });
});
