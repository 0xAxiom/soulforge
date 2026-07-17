import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import matter from "gray-matter";
import { resolveMcpRootPath } from "./roots.js";

export interface SoulStateInput {
  soul_path?: string;
}

export interface SoulStateOutput {
  name: string;
  version: string;
  model_hint: string | null;
  capabilities: string[];
  refusals: string[];
  voice_notes: string | null;
  raw_markdown: string;
}

export interface SoulIndexEntry {
  slug: string;
  name: string;
  version: string;
  capabilities: string[];
  refusals: string[];
  resource_uri: string;
}

const soulsDir = resolve(
  new URL("../../../..", import.meta.url).pathname,
  "souls/examples"
);
const soulRoot = { name: "souls", uri: "soulforge://souls", path: soulsDir };

function resolveSoulPath(name: string): string {
  const requested =
    name.includes("/") || name.includes("\\")
      ? name
      : name.endsWith(".md")
        ? name
        : `${name}.md`;
  return resolveMcpRootPath({ requested_path: requested, roots: [soulRoot], default_root_name: "souls" }).absolute_path;
}

export function soulState(input: SoulStateInput): SoulStateOutput {
  const name = input.soul_path ?? "starter-soul.md";
  const absPath = resolveSoulPath(name);

  const raw = readFileSync(absPath, "utf8");
  const { data } = matter(raw);

  const fm = data as Record<string, unknown>;

  return {
    name: typeof fm["name"] === "string" ? fm["name"] : "(unknown)",
    version: typeof fm["version"] === "string" ? fm["version"] : "0.0.0",
    model_hint: typeof fm["provider_hint"] === "string" ? fm["provider_hint"] : null,
    capabilities: Array.isArray(fm["scope"])
      ? (fm["scope"] as unknown[]).map(String)
      : [],
    refusals: Array.isArray(fm["refuses"])
      ? (fm["refuses"] as unknown[]).map(String)
      : [],
    voice_notes: typeof fm["voice_notes"] === "string" ? fm["voice_notes"] : null,
    raw_markdown: raw,
  };
}

export function soulIntro(input: SoulStateInput): string {
  const state = soulState(input);
  const caps =
    state.capabilities.length > 0
      ? state.capabilities.map((c) => `- ${c}`).join("\n")
      : "- (no capabilities listed)";
  const refs =
    state.refusals.length > 0
      ? state.refusals.map((r) => `- ${r}`).join("\n")
      : "- (no explicit refusals)";
  return [
    `**${state.name}** (v${state.version})`,
    "",
    "Capabilities:",
    caps,
    "",
    "Will not:",
    refs,
    ...(state.voice_notes ? ["", `Voice: ${state.voice_notes}`] : []),
  ].join("\n");
}

export function rawSoul(name: string): string {
  return readFileSync(resolveSoulPath(name), "utf8");
}

export function listSouls(): string[] {
  return readdirSync(soulsDir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.replace(/\.md$/, ""));
}

export function soulIndex(): SoulIndexEntry[] {
  return listSouls()
    .map((slug) => {
      const state = soulState({ soul_path: slug });
      return {
        slug,
        name: state.name,
        version: state.version,
        capabilities: state.capabilities,
        refusals: state.refusals,
        resource_uri: `soulforge://souls/${slug}`,
      };
    })
    .sort((a, b) => a.slug.localeCompare(b.slug));
}
