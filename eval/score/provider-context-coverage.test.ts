import { describe, expect, it } from "vitest";
import { compileInstructionContext, currentTimeProvider, requestFieldProvider, type ContextProvider } from "../../tools/provider-context/src/index.js";
import { scoreProviderContextCoverage } from "./provider-context-coverage.js";

const flagsProvider: ContextProvider<Record<string, unknown>> = {
  name: "feature_flags",
  description: "Feature gates for the current turn",
  resolve: () => ({ allow_live_actions: false, surface: "telegram" }),
};

describe("scoreProviderContextCoverage", () => {
  it("passes compiled provider context with static/dynamic separation", async () => {
    const compiled = await compileInstructionContext({
      now: new Date("2026-05-26T12:00:00.000Z"),
      request: { relationship: "operator" },
      staticInstructions: [
        { name: "identity", content: "You are a receipt-oriented agent." },
      ],
      providers: [
        currentTimeProvider(),
        requestFieldProvider("relationship", "relationship", "Caller relationship for this turn"),
        flagsProvider,
      ],
    });

    const report = scoreProviderContextCoverage(compiled, {
      expectedProviderNames: ["current_time", "feature_flags", "relationship"],
      forbiddenStaticSubstrings: ["2026-05-26T12:00:00.000Z", "operator"],
    });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.issues).toEqual([]);
    expect(report.coveredProviders).toEqual(["current_time", "feature_flags", "relationship"]);
  });

  it("fails closed on missing providers and unexpected provider issues", async () => {
    const compiled = await compileInstructionContext({
      request: {},
      providers: [requestFieldProvider("relationship", "relationship")],
    });

    const report = scoreProviderContextCoverage(compiled, {
      expectedProviderNames: ["relationship", "current_time"],
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "invalid_value",
      "unexpected_issue",
      "missing_expected_provider",
    ]));
    expect(report.missingProviders).toEqual(["current_time", "relationship"]);
  });

  it("detects dynamic provider values leaked into the static prompt", async () => {
    const compiled = await compileInstructionContext({
      now: new Date("2026-05-26T12:00:00.000Z"),
      staticInstructions: [{ name: "bad_cache", content: "Today is 2026-05-26T12:00:00.000Z" }],
      providers: [currentTimeProvider()],
    });

    const report = scoreProviderContextCoverage(compiled, {
      expectedProviderNames: ["current_time"],
      forbiddenStaticSubstrings: ["2026-05-26T12:00:00.000Z"],
    });

    expect(report.passed).toBe(false);
    expect(report.issues.some((issue) => issue.code === "dynamic_persisted")).toBe(true);
  });

  it("returns missing_provider_context for non-object inputs", () => {
    const report = scoreProviderContextCoverage(null, { expectedProviderNames: ["current_time"] });

    expect(report.passed).toBe(false);
    expect(report.score).toBe(0);
    expect(report.issues[0]?.code).toBe("missing_provider_context");
  });
});
