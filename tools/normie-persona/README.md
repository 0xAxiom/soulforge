# tools/normie-persona

Generates an agent-digestible `PersonaProfile` from a SoulForge soul markdown file and an optional list of NFT traits. The key output is `persona_prompt` — a compact, ready-to-use system-prompt block that encodes the soul's identity, voice, values, scope, refusals, and stable routing tags in under ~400 tokens. It also emits a CrewAI-compatible `crew_brief` (`role`, `goal`, `backstory`) for adapters that expect compressed agent identity fields.

No model calls. No API keys. Deterministic given the same soul + traits.

## Why

Agents that impersonate a Normie NFT, a soul-defined specialist, or any character need to translate a soul markdown file into a form they can act on in every turn. This module does that translation once, at startup, and returns a typed object every part of the system can use without re-parsing the soul.

NFT traits (mood, faction, alignment, energy) from ERC-721 metadata are accepted as optional overlays that appear in the `persona_prompt`, the returned `traits` array, and normalized `persona_tags` for routers or memory indexes.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `buildPersona` | soul path, optional traits | `PersonaResult` (ok or error) | None (file read only) | Deterministic given same soul + traits |

## API

```ts
import { buildPersona } from "./tools/normie-persona/src/index.js";
import type { PersonaProfile, NftTrait } from "./tools/normie-persona/src/index.js";

const traits: NftTrait[] = [
  { trait_type: "Mood", value: "Chaotic" },
  { trait_type: "Faction", value: "Builder" },
];

const result = buildPersona({
  soulPath: "souls/examples/starter-soul.md",
  traits,
  includeVoiceExample: false,   // default: false
});

if (result.ok) {
  const { profile } = result;

  // Use as system prompt directly:
  callModel({ system: profile.persona_prompt, ... });

  // Or inspect individual fields:
  console.log(profile.name);             // "starter"
  console.log(profile.soul_version);     // "starter@0.1.0"
  console.log(profile.scope);            // string[]
  console.log(profile.refuses);          // string[]
  console.log(profile.voice.traits);     // bullet strings from # Voice
  console.log(profile.values);           // bullet strings from # Values
  console.log(profile.identity_summary); // first paragraph of # Identity
  console.log(profile.traits);           // NftTrait[] passed in
  console.log(profile.persona_tags);     // stable lower-kebab routing tags
  console.log(profile.crew_brief.role);  // CrewAI-style compressed identity
} else {
  console.error(result.error);
}
```

## PersonaProfile shape

| Field | Type | Source |
| --- | --- | --- |
| `name` | `string` | frontmatter `name` |
| `version` | `string` | frontmatter `version` |
| `soul_version` | `string` | `name@version` |
| `scope` | `string[]` | frontmatter `scope` list |
| `refuses` | `string[]` | frontmatter `refuses` list |
| `identity_summary` | `string` | First paragraph of `# Identity` section |
| `voice.traits` | `string[]` | Bullets from `# Voice` section |
| `voice.preamble_banned` | `string[]` | Sycophantic openers the soul forbids |
| `values` | `string[]` | Bullets from `# Values` section |
| `traits` | `NftTrait[]` | Caller-supplied NFT traits |
| `persona_tags` | `string[]` | Normalized `name:`, `scope:`, `voice:`, `value:`, `refuses:`, and `trait:` tags |
| `crew_brief.role` | `string` | `name` + first `scope` item |
| `crew_brief.goal` | `string` | Concatenated `scope` items, or a fail-closed default |
| `crew_brief.backstory` | `string` | `# Identity`, `# Voice`, `# Values`, `refuses`, and traits compressed into one audit-friendly paragraph |
| `persona_prompt` | `string` | Assembled system-prompt block |
| `source_path` | `string` | Resolved absolute path to soul file |

## persona_prompt format

```
You are {name} (soul version: {name}@{version}).
{identity_summary — first paragraph of # Identity}

Scope — what you do:
  • {scope item}
  ...

Voice — how you speak:
  • {voice bullet}
  ...

Values — what you prioritize:
  • {values bullet}
  ...

You refuse:
  • {refusal}
  ...

Trait overrides from NFT metadata:
  • Mood: Chaotic
  • Faction: Builder
  ...

Routing tags: name:starter, scope:demonstrate-the-minimum-viable-soul, trait:mood=chaotic
```

Tags are lower-kebab, deduplicated, and bounded to stable prefixes so downstream routers can match persona capabilities without scraping prose.

## Demo

```sh
tsx tools/normie-persona/examples/demo.ts
```

## Relationship to other primitives

- **`eval/score/persona-fidelity.ts`** — after the agent responds, the fidelity scorer checks whether the output honored the soul. `normie-persona` builds the prompt input; `persona-fidelity` scores the output.
- **`souls/`** — normie-persona reads any soul without modification. Souls don't need new frontmatter fields.
- **CrewAI-style adapters** — `crew_brief` maps SoulForge's richer `Identity` + `Voice` + `Values` sections into `role`, `goal`, and `backstory` without losing the auditable source fields.
- **`memory/`** — the returned `PersonaProfile` is JSON-serializable and can be stored in long-term memory for cross-session consistency.
- **`endpoints/`** — endpoint handlers can call `buildPersona` at startup and include `profile.persona_prompt` in every model system prompt without re-parsing the soul per request.
