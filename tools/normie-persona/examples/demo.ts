/**
 * Demo: buildPersona from starter-soul + example Normie NFT traits.
 *
 * Run:
 *   tsx tools/normie-persona/examples/demo.ts
 */

import { resolve } from "node:path";
import { buildPersona } from "../src/index.js";

const REPO_ROOT = resolve(new URL("../../../", import.meta.url).pathname);

// Example traits as would come from ERC-721 metadata or OpenSea API
const normieTraits = [
  { trait_type: "Mood", value: "Chaotic" },
  { trait_type: "Faction", value: "Builder" },
  { trait_type: "Alignment", value: "Neutral Good" },
  { trait_type: "Energy", value: 88 },
];

// Load from starter-soul
const starterResult = buildPersona({
  soulPath: resolve(REPO_ROOT, "souls/examples/starter-soul.md"),
  traits: normieTraits,
  includeVoiceExample: true,
});

if (!starterResult.ok) {
  console.error("Failed:", starterResult.error);
  process.exit(1);
}

const { profile } = starterResult;
console.log("=== PersonaProfile ===");
console.log("name:", profile.name);
console.log("version:", profile.soul_version);
console.log("scope items:", profile.scope.length);
console.log("refuses items:", profile.refuses.length);
console.log("voice traits:", profile.voice.traits.length);
console.log("values:", profile.values.length);
console.log("nft traits:", profile.traits.length);
console.log("persona tags:", profile.persona_tags.join(", "));
console.log("identity_summary:", profile.identity_summary.slice(0, 80), "...");
console.log("");
console.log("=== crew_brief (CrewAI-compatible role / goal / backstory) ===");
console.log(JSON.stringify(profile.crew_brief, null, 2));
console.log("");
console.log("=== persona_prompt (ready to use as system prompt) ===");
console.log(profile.persona_prompt);
console.log("");

// Load tool-planner soul with no traits
const toolPlannerResult = buildPersona({
  soulPath: resolve(REPO_ROOT, "souls/examples/tool-planner-soul.md"),
});

if (!toolPlannerResult.ok) {
  console.error("Failed:", toolPlannerResult.error);
  process.exit(1);
}

console.log("=== tool-planner persona (no traits) ===");
console.log(toolPlannerResult.profile.persona_prompt);
