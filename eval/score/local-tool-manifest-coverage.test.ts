import { describe, expect, it } from "vitest";
import { buildLocalToolManifest } from "../../tools/local-tool-manifest/src/index.js";
import { scoreLocalToolManifestCoverage } from "./local-tool-manifest-coverage.js";

const schema = { type: "object", properties: {}, additionalProperties: false };

const manifest = buildLocalToolManifest([
  {
    name: "knowledge-retriever",
    source_path: "tools/knowledge-retriever/src/index.ts",
    description: "Search curated knowledge and return cited chunks for agent context.",
    side_effect: "read",
    input_schema: schema,
    output_schema: schema,
    tags: ["retrieval", "knowledge"],
  },
  {
    name: "wallet-profiler",
    source_path: "tools/wallet-profiler/src/index.ts",
    description: "Read wallet activity and produce an agent-digestible profile.",
    side_effect: "economic",
    input_schema: schema,
    output_schema: schema,
    networks: ["base"],
    tags: ["wallet"],
    dry_run_default: true,
  },
]);

describe("scoreLocalToolManifestCoverage", () => {
  it("passes a ready local tool manifest with context-safe entries", () => {
    const report = scoreLocalToolManifestCoverage(manifest, {
      expectedToolNames: ["knowledge-retriever", "wallet-profiler"],
    });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.issues).toEqual([]);
    expect(report.coveredTools).toEqual(["knowledge-retriever", "wallet-profiler"]);
  });

  it("fails closed on unsafe side-effecting tools and missing schemas", () => {
    const brokenManifest = buildLocalToolManifest([
      {
        name: "paid-sender",
        source_path: "tools/paid-sender/src/index.ts",
        description: "Send a paid action from an agent endpoint.",
        side_effect: "economic",
        tags: ["payment"],
      },
    ], { require_schemas: false, require_dry_run_for_side_effects: false });

    const report = scoreLocalToolManifestCoverage(brokenManifest, {
      expectedToolNames: ["paid-sender", "wallet-profiler"],
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "missing_schema",
      "missing_dry_run_default",
      "missing_network_scope",
      "missing_expected_tool",
    ]));
    expect(report.missingTools).toEqual(["wallet-profiler"]);
  });

  it("returns missing_manifest for non-object inputs", () => {
    const report = scoreLocalToolManifestCoverage(null, { expectedToolNames: ["wallet-profiler"] });

    expect(report.passed).toBe(false);
    expect(report.score).toBe(0);
    expect(report.issues[0]?.code).toBe("missing_manifest");
  });
});
