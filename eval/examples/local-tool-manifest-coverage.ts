import { buildLocalToolManifest } from "../../tools/local-tool-manifest/src/index.js";
import { scoreLocalToolManifestCoverage } from "../score/local-tool-manifest-coverage.js";

const schema = { type: "object", properties: {}, additionalProperties: false };

const manifest = buildLocalToolManifest([
  {
    name: "knowledge-retriever",
    source_path: "tools/knowledge-retriever/src/index.ts",
    description: "Search curated product knowledge and return cited chunks.",
    side_effect: "read",
    input_schema: schema,
    output_schema: schema,
    tags: ["knowledge", "retrieval"],
  },
  {
    name: "wallet-profiler",
    source_path: "tools/wallet-profiler/src/index.ts",
    description: "Read wallet activity and produce an agent-digestible profile.",
    side_effect: "economic",
    input_schema: schema,
    output_schema: schema,
    tags: ["wallet", "base"],
    networks: ["base"],
    dry_run_default: true,
  },
]);

const report = scoreLocalToolManifestCoverage(manifest, {
  expectedToolNames: ["knowledge-retriever", "wallet-profiler"],
});

console.log(JSON.stringify(report, null, 2));
