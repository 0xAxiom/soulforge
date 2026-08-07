// ─── Input ───────────────────────────────────────────────────────────────────

/** A single NFT trait as returned by ERC-721 metadata or OpenSea's API. */
export interface NftTrait {
  readonly trait_type: string;
  readonly value: string | number;
}

export interface PersonaOptions {
  /** Absolute or relative path to a SoulForge soul markdown file. */
  readonly soulPath: string;
  /** Optional NFT traits that tune the persona (e.g. Normie mood, faction, etc.). */
  readonly traits?: readonly NftTrait[];
  /** When true, `persona_prompt` includes a short example of how the agent speaks. */
  readonly includeVoiceExample?: boolean;
}

/** CrewAI-compatible compressed identity fields derived from a richer SoulForge soul. */
export interface PersonaCrewBrief {
  /** Functional role the agent should occupy in a task router or crew. */
  readonly role: string;
  /** Primary objective, usually the first declared scope item. */
  readonly goal: string;
  /** Auditable personality/context summary assembled from Identity, Voice, Values, and refusals. */
  readonly backstory: string;
}

// ─── Output ──────────────────────────────────────────────────────────────────

export interface PersonaVoice {
  /** Bullet-point voice rules extracted from the soul's # Voice section. */
  readonly traits: readonly string[];
  /** Sycophantic opener phrases the soul's voice forbids. */
  readonly preamble_banned: readonly string[];
}

export interface PersonaProfile {
  readonly name: string;
  readonly version: string;
  /** Combined identifier: `name@version`. */
  readonly soul_version: string;
  /** What this agent does — from the soul's `scope` frontmatter list. */
  readonly scope: readonly string[];
  /** What this agent will not do — from the soul's `refuses` frontmatter list. */
  readonly refuses: readonly string[];
  /** First paragraph of the soul's `# Identity` section. Empty string if absent. */
  readonly identity_summary: string;
  /** Parsed voice rules. */
  readonly voice: PersonaVoice;
  /** Bullet-point values extracted from the soul's `# Values` section. */
  readonly values: readonly string[];
  /** NFT traits passed in at call time (empty array if none supplied). */
  readonly traits: readonly NftTrait[];
  /** Stable, lower-kebab tags for routers and retrieval indexes. */
  readonly persona_tags: readonly string[];
  /** CrewAI-style role/goal/backstory adapter for systems that expect that triad. */
  readonly crew_brief: PersonaCrewBrief;
  /**
   * Compact system-prompt-style block the caller can prepend to any agent
   * invocation. Encodes name, scope, voice rules, refuses, and trait overrides
   * in under ~400 tokens.
   */
  readonly persona_prompt: string;
  /** Resolved absolute path of the source soul file. */
  readonly source_path: string;
}

// ─── Error ────────────────────────────────────────────────────────────────────

export type PersonaResult =
  | { readonly ok: true; readonly profile: PersonaProfile }
  | { readonly ok: false; readonly error: string };
