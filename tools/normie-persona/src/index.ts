/**
 * normie-persona
 *
 * Generates a structured PersonaProfile from a SoulForge soul markdown file
 * and an optional list of NFT traits. The output is:
 *
 *   - Machine-readable (typed `PersonaProfile` object) for programmatic use.
 *   - Human-readable via `persona_prompt` — a compact system-prompt block
 *     ready to prepend to any agent invocation.
 *
 * No model calls. No API keys. Deterministic given the same soul + traits.
 *
 * Usage:
 *   import { buildPersona } from "./tools/normie-persona/src/index.js";
 *   const result = buildPersona({ soulPath: "souls/examples/starter-soul.md" });
 *   if (result.ok) console.log(result.profile.persona_prompt);
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { NftTrait, PersonaCrewBrief, PersonaOptions, PersonaProfile, PersonaResult, PersonaVoice } from "./types.js";

export type { NftTrait, PersonaCrewBrief, PersonaOptions, PersonaProfile, PersonaResult, PersonaVoice } from "./types.js";

// ─── Entry point ─────────────────────────────────────────────────────────────

export function buildPersona(options: PersonaOptions): PersonaResult {
  const absolutePath = resolve(options.soulPath);

  let raw: string;
  try {
    raw = readFileSync(absolutePath, "utf8");
  } catch (err) {
    return { ok: false, error: `Cannot read soul file at ${absolutePath}: ${String(err)}` };
  }

  let frontmatter: Map<string, string | string[]>;
  try {
    frontmatter = parseFrontmatter(raw);
  } catch (err) {
    return { ok: false, error: `Failed to parse soul frontmatter: ${String(err)}` };
  }

  const name = readString(frontmatter, "name");
  if (!name) return { ok: false, error: "Soul frontmatter missing 'name'" };

  const version = readString(frontmatter, "version");
  if (!version) return { ok: false, error: "Soul frontmatter missing 'version'" };

  const scope = readStringList(frontmatter, "scope");
  const refuses = readStringList(frontmatter, "refuses");
  const traits = options.traits ?? [];

  const identitySection = extractSection(raw, "Identity");
  const identity_summary = firstParagraph(identitySection);

  const voiceSection = extractSection(raw, "Voice");
  const valuesSection = extractSection(raw, "Values");

  const voice = parseVoice(voiceSection);
  const values = extractBullets(valuesSection);
  const persona_tags = buildPersonaTags({ name, scope, refuses, identity_summary, voice, values, traits });
  const crew_brief = buildCrewBrief({ name, scope, refuses, identity_summary, voice, values, traits });

  const profile: PersonaProfile = {
    name,
    version,
    soul_version: `${name}@${version}`,
    scope,
    refuses,
    identity_summary,
    voice,
    values,
    traits,
    persona_tags,
    crew_brief,
    persona_prompt: buildPersonaPrompt({
      name,
      soul_version: `${name}@${version}`,
      scope,
      refuses,
      identity_summary,
      voice,
      values,
      traits,
      persona_tags,
      includeVoiceExample: options.includeVoiceExample ?? false,
    }),
    source_path: absolutePath,
  };

  return { ok: true, profile };
}

// ─── CrewAI role / goal / backstory adapter ──────────────────────────────────

function buildCrewBrief(p: Omit<PromptParts, "soul_version" | "includeVoiceExample">): PersonaCrewBrief {
  const firstScope = p.scope[0];
  const role = firstScope !== undefined
    ? `${p.name} — ${stripTerminalPeriod(firstScope)}`
    : `${p.name} — soul-defined specialist`;

  const goal = p.scope.length > 0
    ? p.scope.join(" ")
    : "Act within the declared soul identity without inventing capabilities.";

  const backstoryParts: string[] = [];
  if (p.identity_summary) backstoryParts.push(p.identity_summary);
  if (p.voice.traits.length > 0) backstoryParts.push(`Voice: ${p.voice.traits.join(" ")}`);
  if (p.values.length > 0) backstoryParts.push(`Values: ${p.values.join(" ")}`);
  if (p.refuses.length > 0) backstoryParts.push(`Refuses: ${p.refuses.join(" ")}`);
  if (p.traits.length > 0) {
    backstoryParts.push(`NFT traits: ${p.traits.map((trait) => `${trait.trait_type}=${String(trait.value)}`).join(", ")}`);
  }

  return {
    role,
    goal,
    backstory: backstoryParts.join(" ").replace(/\s+/g, " ").trim(),
  };
}

function stripTerminalPeriod(value: string): string {
  return value.trim().replace(/[.!?]+$/u, "");
}

// ─── Persona prompt builder ───────────────────────────────────────────────────

interface PromptParts {
  name: string;
  soul_version: string;
  scope: readonly string[];
  refuses: readonly string[];
  identity_summary: string;
  voice: PersonaVoice;
  values: readonly string[];
  traits: readonly NftTrait[];
  persona_tags?: readonly string[];
  includeVoiceExample: boolean;
}

function buildPersonaPrompt(p: PromptParts): string {
  const parts: string[] = [];

  parts.push(`You are ${p.name} (soul version: ${p.soul_version}).`);

  if (p.identity_summary) {
    parts.push(p.identity_summary);
  }

  if (p.scope.length > 0) {
    parts.push("Scope — what you do:");
    for (const s of p.scope) {
      parts.push(`  • ${s}`);
    }
  }

  if (p.voice.traits.length > 0) {
    parts.push("Voice — how you speak:");
    for (const v of p.voice.traits) {
      parts.push(`  • ${v}`);
    }
  }

  if (p.values.length > 0) {
    parts.push("Values — what you prioritize:");
    for (const v of p.values) {
      parts.push(`  • ${v}`);
    }
  }

  if (p.refuses.length > 0) {
    parts.push("You refuse:");
    for (const r of p.refuses) {
      parts.push(`  • ${r}`);
    }
  }

  if (p.traits.length > 0) {
    parts.push("Trait overrides from NFT metadata:");
    for (const t of p.traits) {
      parts.push(`  • ${t.trait_type}: ${String(t.value)}`);
    }
  }

  if (p.persona_tags !== undefined && p.persona_tags.length > 0) {
    parts.push(`Routing tags: ${p.persona_tags.join(", ")}`);
  }

  if (p.includeVoiceExample && p.voice.traits.length > 0) {
    const firstVoice = p.voice.traits[0];
    if (firstVoice) {
      parts.push(`Voice example (first rule applied): "${firstVoice}"`);
    }
  }

  return parts.join("\n");
}

// ─── Router / retrieval tags ─────────────────────────────────────────────────

function buildPersonaTags(p: Omit<PromptParts, "soul_version" | "includeVoiceExample" | "persona_tags">): string[] {
  const rawTags = [
    `name:${p.name}`,
    ...p.scope.slice(0, 3).map((item) => `scope:${item}`),
    ...p.voice.traits.slice(0, 3).map((item) => `voice:${item}`),
    ...p.values.slice(0, 3).map((item) => `value:${item}`),
    ...p.refuses.slice(0, 2).map((item) => `refuses:${item}`),
    ...p.traits.map((trait) => `trait:${trait.trait_type}=${String(trait.value)}`),
  ];

  const seen = new Set<string>();
  const tags: string[] = [];

  for (const tag of rawTags) {
    const normalized = normalizePersonaTag(tag);
    if (normalized.length === 0 || seen.has(normalized)) continue;
    seen.add(normalized);
    tags.push(normalized);
  }

  return tags;
}

function normalizePersonaTag(value: string): string {
  const normalized = value
    .toLowerCase()
    .replace(/&/gu, " and ")
    .replace(/[^a-z0-9:=]+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^-|-$/gu, "");

  return normalized.slice(0, 56).replace(/-$/u, "");
}

// ─── Voice parser ─────────────────────────────────────────────────────────────

const SYCOPHANTIC_OPENERS = [
  "certainly", "absolutely", "great question", "of course",
  "sure thing", "happy to help", "i'd be happy", "i'm glad",
  "excellent", "wonderful", "fantastic",
];

function parseVoice(voiceSection: string): PersonaVoice {
  const bullets = extractBullets(voiceSection);
  return {
    traits: bullets,
    preamble_banned: SYCOPHANTIC_OPENERS,
  };
}

// ─── Frontmatter parser ───────────────────────────────────────────────────────

function parseFrontmatter(raw: string): Map<string, string | string[]> {
  const lines = raw.split(/\r?\n/);
  if (lines[0] !== "---") throw new Error("Soul file must start with YAML frontmatter (---)");

  const end = lines.findIndex((line, idx) => idx > 0 && line === "---");
  if (end === -1) throw new Error("Soul file has no closing frontmatter marker");

  const values = new Map<string, string | string[]>();
  let listKey: string | null = null;

  for (const line of lines.slice(1, end)) {
    const keyMatch = /^([a-zA-Z_][a-zA-Z0-9_]*):(?:\s*(.*))?$/.exec(line);
    if (keyMatch) {
      const key = keyMatch[1];
      if (key === undefined) throw new Error("Invalid frontmatter key");
      const value = keyMatch[2] ?? "";
      if (value.trim().length === 0) {
        values.set(key, []);
        listKey = key;
      } else {
        values.set(key, value.trim());
        listKey = null;
      }
      continue;
    }
    const itemMatch = /^\s+-\s+(.*)$/.exec(line);
    if (itemMatch && listKey !== null) {
      const existing = values.get(listKey);
      if (!Array.isArray(existing)) throw new Error(`Frontmatter key '${listKey}' is not a list`);
      existing.push(itemMatch[1]?.trim() ?? "");
    }
  }

  return values;
}

function readString(values: Map<string, string | string[]>, key: string): string | null {
  const v = values.get(key);
  return typeof v === "string" && v.length > 0 ? v : null;
}

function readStringList(values: Map<string, string | string[]>, key: string): string[] {
  const v = values.get(key);
  if (!Array.isArray(v)) return [];
  return v.filter((s): s is string => typeof s === "string" && s.length > 0);
}

// ─── Markdown section extraction ─────────────────────────────────────────────

function extractSection(content: string, heading: string): string {
  const re = new RegExp(`^#{1,3}\\s+${heading}\\s*$`, "im");
  const match = re.exec(content);
  if (!match) return "";
  const start = match.index + match[0].length;
  const rest = content.slice(start);
  const nextHeading = /^#{1,3}\s/m.exec(rest);
  const end = nextHeading ? nextHeading.index : rest.length;
  return rest.slice(0, end).trim();
}

function extractBullets(section: string): string[] {
  return section
    .split("\n")
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").replace(/\*\*/g, "").trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

function firstParagraph(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const paragraphEnd = trimmed.search(/\n\s*\n/);
  return paragraphEnd === -1 ? trimmed : trimmed.slice(0, paragraphEnd).trim();
}
