import { describe, expect, it } from "vitest";
import { buildLocalToolManifest, formatLocalToolManifest, selectContextTools, type LocalToolDescriptor } from "./index.js";

const schema = { type: "object", properties: {}, additionalProperties: false };
const descriptors: LocalToolDescriptor[] = [
  {
    name: "knowledge-retriever",
    source_path: "tools/knowledge-retriever/src/index.ts",
    description: "Search curated corpus documents and return provenance-carrying chunks.",
    side_effect: "read",
    input_schema: schema,
    output_schema: schema,
    tags: ["retrieval", "context"],
  },
  {
    name: "bankr-swap",
    source_path: "tools/bankr/src/index.ts",
    description: "Prepare token swap requests with receipts and dry-run guardrails.",
    side_effect: "economic",
    networks: ["base"],
    input_schema: schema,
    output_schema: schema,
    tags: ["finance", "base"],
    dry_run_default: true,
  },
];

describe("local-tool-manifest", () => {
  it("builds a deterministic inspectable manifest from descriptors", () => {
    const manifest = buildLocalToolManifest([...descriptors].reverse());

    expect(manifest.ready_for_context).toBe(true);
    expect(manifest.entries.map((entry) => entry.name)).toEqual(["bankr-swap", "knowledge-retriever"]);
    expect(manifest.manifest_id).toMatch(/^[a-f0-9]{64}$/);
    expect(buildLocalToolManifest(descriptors).manifest_id).toBe(manifest.manifest_id);
  });

  it("fails closed on unsafe discovery surfaces", () => {
    const manifest = buildLocalToolManifest([
      {
        name: "BadName",
        source_path: "../secrets.ts",
        description: "bad",
        side_effect: "publish",
      },
    ]);

    expect(manifest.ready_for_context).toBe(false);
    expect(manifest.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "invalid_name",
      "invalid_source_path",
      "missing_input_schema",
      "missing_output_schema",
      "missing_dry_run_default",
    ]));
  });

  it("requires economic tools to declare network scope", () => {
    const manifest = buildLocalToolManifest([
      {
        name: "send-usdc",
        source_path: "tools/send-usdc/src/index.ts",
        description: "Send USDC from a scoped wallet with receipts.",
        side_effect: "economic",
        input_schema: schema,
        output_schema: schema,
        dry_run_default: true,
      },
    ]);

    expect(manifest.ready_for_context).toBe(false);
    expect(manifest.issues.map((issue) => issue.code)).toContain("missing_network_scope");
  });

  it("selects context-safe tools with read-first ordering", () => {
    const manifest = buildLocalToolManifest(descriptors, { context_tag_allowlist: ["retrieval", "finance"] });
    const selected = selectContextTools(manifest, 2);

    expect(selected.map((entry) => entry.name)).toEqual(["knowledge-retriever", "bankr-swap"]);
    expect(formatLocalToolManifest(manifest, "demo")).toContain("demo: 2 tools");
  });

  it("detects duplicate names", () => {
    const manifest = buildLocalToolManifest([descriptors[0]!, { ...descriptors[0]!, source_path: "tools/other/src/index.ts" }]);

    expect(manifest.ready_for_context).toBe(false);
    expect(manifest.issues.filter((issue) => issue.code === "duplicate_name")).toHaveLength(2);
  });
});
