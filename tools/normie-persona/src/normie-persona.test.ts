import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPersona } from "./index.js";

const REPO_ROOT = resolve(new URL("../../../", import.meta.url).pathname);

describe("normie-persona", () => {
  it("builds a deterministic persona prompt and CrewAI-compatible brief", () => {
    const result = buildPersona({
      soulPath: resolve(REPO_ROOT, "souls/examples/starter-soul.md"),
      traits: [
        { trait_type: "Mood", value: "Chaotic" },
        { trait_type: "Energy", value: 88 },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);

    expect(result.profile.persona_prompt).toContain("You are starter (soul version: starter@0.2.0).");
    expect(result.profile.persona_prompt).toContain("Trait overrides from NFT metadata:");
    expect(result.profile.crew_brief.role).toBe("starter — Demonstrate the minimum viable soul");
    expect(result.profile.crew_brief.goal).toContain("Be usable as a starting point");
    expect(result.profile.crew_brief.backstory).toContain("Voice: Direct.");
    expect(result.profile.crew_brief.backstory).toContain("Values: Truth before reassurance.");
    expect(result.profile.crew_brief.backstory).toContain("NFT traits: Mood=Chaotic, Energy=88");
    expect(result.profile.persona_tags).toContain("name:starter");
    expect(result.profile.persona_tags).toContain("trait:mood=chaotic");
    expect(result.profile.persona_prompt).toContain("Routing tags: name:starter");
  });

  it("normalizes and deduplicates persona tags for routing", () => {
    const result = buildPersona({
      soulPath: resolve(REPO_ROOT, "souls/examples/starter-soul.md"),
      traits: [
        { trait_type: "Mood", value: "Neutral Good" },
        { trait_type: "Mood", value: "Neutral   Good" },
        { trait_type: "Trait & Role", value: "Builder/Reviewer" },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);

    expect(result.profile.persona_tags.filter((tag) => tag === "trait:mood=neutral-good")).toHaveLength(1);
    expect(result.profile.persona_tags).toContain("trait:trait-and-role=builder-reviewer");
  });

  it("fails closed when required frontmatter is missing", () => {
    const result = buildPersona({ soulPath: resolve(REPO_ROOT, "README.md") });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected README.md to fail soul parsing");
    expect(result.error).toContain("Soul file must start with YAML frontmatter");
  });
});
