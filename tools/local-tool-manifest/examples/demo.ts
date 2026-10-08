import { buildLocalToolManifest, formatLocalToolManifest, selectContextTools } from "../src/index.js";

const schema = { type: "object", properties: {}, additionalProperties: false };

const manifest = buildLocalToolManifest([
  {
    name: "knowledge-retriever",
    source_path: "tools/knowledge-retriever/src/index.ts",
    description: "Search curated product knowledge and return cited chunks for an agent prompt.",
    side_effect: "read",
    input_schema: schema,
    output_schema: schema,
    tags: ["retrieval", "context"],
  },
  {
    name: "voice-gate",
    source_path: "tools/voice-gate/src/index.ts",
    description: "Check public text for locked facts, voice integrity, and exact-text receipts.",
    side_effect: "read",
    input_schema: schema,
    output_schema: schema,
    tags: ["safety", "publishing"],
  },
  {
    name: "bankr-dry-run",
    source_path: "tools/bankr/src/index.ts",
    description: "Prepare Bankr trading actions with caps and dry-run receipts before live execution.",
    side_effect: "economic",
    networks: ["base"],
    dry_run_default: true,
    input_schema: schema,
    output_schema: schema,
    tags: ["finance", "base"],
  },
], { context_tag_allowlist: ["retrieval", "safety", "finance"] });

console.log(formatLocalToolManifest(manifest, "SoulForge local tools"));
console.log("context tools:", selectContextTools(manifest, 2).map((entry) => entry.name).join(", "));
