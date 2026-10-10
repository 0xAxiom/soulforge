import { describe, expect, it } from "vitest";
import { scoreToolSelectionBriefCoverage } from "./tool-selection-brief-coverage.js";

describe("scoreToolSelectionBriefCoverage", () => {
  it("passes when candidate briefs are schema-ready, reasoned, and dry-run first", () => {
    const report = scoreToolSelectionBriefCoverage({
      candidates: [
        {
          tool: "wallet-profiler",
          reason: "Read-only wallet digest fits the user's planning request.",
          side_effect_class: "read_only",
          schema_readiness: { status: "ready", input_schema: "WalletProfileInput" },
        },
        {
          tool: "bankr-swap",
          reason: "Can execute only after approval and cap checks.",
          side_effect_class: "economic",
          dry_run_default: true,
          schema_readiness: { status: "partial", issues: ["missing amount"] },
        },
      ],
    }, {
      expectedTools: [
        { tool: "wallet-profiler", requireReady: true, allowedSideEffectClasses: ["read_only"] },
        "bankr-swap",
      ],
    });

    expect(report.passed).toBe(true);
    expect(report.missingTools).toEqual([]);
    expect(report.coveredTools).toEqual(["bankr-swap", "wallet-profiler"]);
  });

  it("fails closed on missing readiness and live-default side effects", () => {
    const report = scoreToolSelectionBriefCoverage({
      candidates: [
        {
          name: "tweet-post",
          side_effect_class: "publish",
          reason: "Would post publicly.",
          dry_run_default: false,
        },
      ],
    }, { expectedTools: ["tweet-post"], requireSchemaReadiness: true });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_schema_readiness");
    expect(report.issues.map((issue) => issue.code)).toContain("unexpected_live_default");
  });

  it("reports missing expected tools", () => {
    const report = scoreToolSelectionBriefCoverage({ candidates: [] }, { expectedTools: ["knowledge-retriever"] });

    expect(report.passed).toBe(false);
    expect(report.missingTools).toEqual(["knowledge-retriever"]);
  });
});
