import { describe, expect, it } from "vitest";
import { validateSockets, type TypedStepDefinition } from "../../tools/socket-validator/src/index.js";
import { scoreSocketValidationCoverage } from "./socket-validation-coverage.js";

const readySteps: TypedStepDefinition[] = [
  {
    name: "fetch",
    output_event_type: "fetch.done",
    run: async () => ({ content: "hello", keywords: ["agent"] }),
    output_schema: {
      properties: {
        content: { type: "string" },
        keywords: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "summarize",
    output_event_type: "summarize.done",
    run: async () => ({ summary: "agent summary" }),
    input_schema: {
      properties: {
        content: { type: "string" },
        keywords: { type: "array", items: { type: "string" } },
      },
      required: ["content", "keywords"],
    },
    output_schema: {
      properties: { summary: { type: "string" } },
    },
  },
];

const brokenSteps: TypedStepDefinition[] = [
  {
    name: "extract",
    output_event_type: "extract.done",
    run: async () => ({ items: ["a"] }),
    output_schema: { properties: { items: { type: "array", items: { type: "string" } } } },
  },
  {
    name: "rank",
    output_event_type: "rank.done",
    run: async () => ({ ranked: [] }),
    input_schema: {
      properties: {
        items: { type: "string" },
        topic: { type: "string" },
        optional_title: { type: "string" },
      },
      required: ["items", "topic"],
    },
    output_schema: { properties: { ranked: { type: "array", items: { type: "string" } } } },
  },
];

describe("scoreSocketValidationCoverage", () => {
  it("passes a valid socket-validation result with expected final keys", () => {
    const result = validateSockets(readySteps, ["url"]);
    const report = scoreSocketValidationCoverage(result, {
      expectedFinalKeys: ["url", "content", "keywords", "summary"],
    });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.issues).toEqual([]);
    expect(report.coveredFinalKeys).toEqual(["content", "keywords", "summary", "url"]);
  });

  it("passes expected socket errors and warnings when invalid wiring is intentional", () => {
    const result = validateSockets(brokenSteps);
    const report = scoreSocketValidationCoverage(result, {
      requireValid: false,
      expectedErrorCodes: ["REQUIRED_INPUT_TYPE_MISMATCH", "MISSING_INPUT_KEY"],
      expectedWarningCodes: ["OPTIONAL_INPUT_KEY_MISSING"],
      expectedFinalKeys: ["items", "ranked"],
    });

    expect(report.passed).toBe(true);
    expect(report.coveredErrorCodes).toEqual(["MISSING_INPUT_KEY", "REQUIRED_INPUT_TYPE_MISMATCH"]);
    expect(report.coveredWarningCodes).toEqual(["OPTIONAL_INPUT_KEY_MISSING"]);
  });

  it("fails closed when expected issue evidence or final handoff keys are missing", () => {
    const result = validateSockets(readySteps);
    const report = scoreSocketValidationCoverage(result, {
      expectedErrorCodes: ["MISSING_INPUT_KEY"],
      expectedFinalKeys: ["summary", "receipt"],
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "missing_expected_error",
      "missing_final_key",
    ]));
    expect(report.missingFinalKeys).toEqual(["receipt"]);
  });

  it("returns missing_result for non-object inputs", () => {
    const report = scoreSocketValidationCoverage(null, { expectedErrorCodes: ["MISSING_INPUT_KEY"] });

    expect(report.passed).toBe(false);
    expect(report.score).toBe(0);
    expect(report.issues[0]?.code).toBe("missing_result");
  });
});
