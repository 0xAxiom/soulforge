import { describe, expect, it } from "vitest";
import { scoreMcpResourceDiscoveryCoverage } from "./mcp-resource-discovery-coverage.js";

const validIndex = {
  server: "soulforge-mcp-server",
  generated_at: "2026-10-14T12:00:00.000Z",
  resource_count: 3,
  resources: [
    {
      uri: "soulforge://tools/registry-scanner",
      name: "registry-scanner",
      primitive: "tools",
      description: "ERC-8257 registry scanner module documentation and callable surface.",
      mime_type: "text/markdown",
      read_receipt_id: "mcp-read-tools-registry-scanner",
    },
    {
      uri: "soulforge://eval/score/persona-fidelity",
      name: "persona-fidelity",
      primitive: "eval",
      description: "Deterministic scorer for soul voice, scope, and refusal boundaries.",
      mime_type: "application/json",
      read_receipt_id: "mcp-read-eval-persona-fidelity",
    },
    {
      uri: "soulforge://observability/trace-viewer",
      name: "trace-viewer",
      primitive: "observability",
      description: "Trace viewer documentation for replayable telemetry inspection.",
      mime_type: "text/markdown; charset=utf-8",
      read_receipt_id: "mcp-read-observability-trace-viewer",
    },
  ],
};

describe("scoreMcpResourceDiscoveryCoverage", () => {
  it("passes a replayable SoulForge MCP resource index", () => {
    const report = scoreMcpResourceDiscoveryCoverage(validIndex, {
      expectedResources: [
        "soulforge://tools/registry-scanner",
        { uri: "soulforge://eval/score/persona-fidelity", primitive: "eval" },
      ],
    });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.issues).toEqual([]);
    expect(report.discoveredResources).toEqual([
      "soulforge://eval/score/persona-fidelity",
      "soulforge://observability/trace-viewer",
      "soulforge://tools/registry-scanner",
    ]);
  });

  it("fails closed on stale counts, missing receipts, duplicates, and expected resources", () => {
    const brokenIndex = {
      ...validIndex,
      resource_count: 5,
      resources: [
        { ...validIndex.resources[0], read_receipt_id: undefined },
        { ...validIndex.resources[0] },
        {
          uri: "soulforge://tools/../secrets",
          name: "bad",
          primitive: "plugins",
          description: "Unsafe traversal-like resource should not enter model context.",
          mime_type: "text/html",
        },
      ],
    };

    const report = scoreMcpResourceDiscoveryCoverage(brokenIndex, {
      expectedResources: ["soulforge://memory/session-resume-context"],
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "stale_resource_count",
      "missing_read_receipt",
      "duplicate_uri",
      "invalid_value",
      "missing_expected_resource",
    ]));
    expect(report.missingResources).toEqual(["soulforge://memory/session-resume-context"]);
  });

  it("returns missing_index for non-object inputs", () => {
    const report = scoreMcpResourceDiscoveryCoverage(null, {
      expectedResources: ["soulforge://tools/registry-scanner"],
    });

    expect(report.passed).toBe(false);
    expect(report.score).toBe(0);
    expect(report.issues[0]?.code).toBe("missing_index");
  });
});
