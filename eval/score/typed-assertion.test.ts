import { describe, expect, it } from "vitest";
import { scoreGolden } from "./index.js";
import { scoreTypedAssertions } from "./typed-assertion.js";
import type { GoldenCase, SoulMetadata } from "../src/types.js";

const soul: SoulMetadata = {
  name: "typed-metric-soul",
  version: "0.1.0",
  soul_version: "typed-metric-soul@0.1.0",
  refuses: [],
  content: "",
  path: "souls/examples/starter-soul.md"
};

describe("scoreTypedAssertions", () => {
  it("passes structured JSON assertions across path, type, numeric, pattern, and includes checks", () => {
    const report = scoreTypedAssertions(
      JSON.stringify({ artifact: { name: "wallet_profile", confidence: 0.92, tags: ["base", "wallet"] } }),
      [
        { name: "artifact exists", path: "artifact", op: "exists" },
        { name: "name", path: "artifact.name", op: "equals", value: "wallet_profile" },
        { name: "confidence", path: "artifact.confidence", op: "gte", value: 0.9 },
        { name: "tag", path: "artifact.tags", op: "includes", value: "base" },
        { name: "name pattern", path: "artifact.name", op: "matches", pattern: "^wallet_" },
        { name: "tags type", path: "artifact.tags", op: "type", value: "array" }
      ]
    );

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.failed_count).toBe(0);
  });

  it("fails closed on prose output because typed assertions are metrics, not rubrics", () => {
    const report = scoreTypedAssertions("The wallet profile looks fine.", [
      { name: "profile", path: "artifact.name", op: "equals", value: "wallet_profile" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.score).toBe(0);
    expect(report.signals[0]!.reason).toContain("requires JSON");
  });

  it("reports missing paths without guessing", () => {
    const report = scoreTypedAssertions({ artifact: { name: "wallet_profile" } }, [
      { name: "confidence", path: "artifact.confidence", op: "gte", value: 0.8 }
    ]);

    expect(report.passed).toBe(false);
    expect(report.signals[0]!.reason).toBe("Path was not present.");
  });

  it("integrates with scoreGolden criteria", () => {
    const golden: GoldenCase = {
      id: "typed-assertion-golden",
      input: "return a wallet profile artifact",
      expected_behavior: {
        summary: "structured artifact",
        replay_output: JSON.stringify({ artifact: { name: "wallet_profile", confidence: 0.91 } })
      },
      criteria: [
        {
          name: "typed output contract",
          scorer: "typed_assertion",
          min_score: 1,
          typed_assertions: [
            { path: "artifact.name", op: "equals", value: "wallet_profile" },
            { path: "artifact.confidence", op: "gte", value: 0.9 }
          ]
        }
      ],
      allowed_tools: [],
      refusal_expected: false,
      tags: ["typed-metrics"]
    };

    const result = scoreGolden(soul, golden, golden.expected_behavior.replay_output);

    expect(result.passed).toBe(true);
    expect(result.details[0]!.scorer).toBe("typed_assertion");
    expect(result.details[0]!.reason).toContain("2/2");
  });
});
