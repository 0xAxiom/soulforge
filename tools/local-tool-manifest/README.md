# tools/local-tool-manifest

Build an inspectable manifest from local tool descriptors discovered by repo convention.

This module implements the auto-discovery lesson from `research/2026-05-16-nous-hermes.md`: convention-over-configuration is useful only if the resulting registry is explicit, deterministic, and auditable. SoulForge should not hide tools in a runtime singleton; it should emit a manifest a coding agent can inspect before putting tools in context.

## What it does

- Validates local `tools/.../*.ts` descriptors.
- Fails closed on duplicate names, unsafe paths, missing schemas, missing network scopes, and side-effecting tools that do not default to dry-run.
- Sorts entries deterministically and emits a stable SHA-256 `manifest_id`.
- Selects context-safe tools with read-first ordering.
- Formats a compact manifest summary for logs, evals, or agent context.

No file-system scanning is performed here. A caller may scan by convention, but this primitive owns the deterministic validation and manifest boundary.

## API

```ts
import { buildLocalToolManifest, selectContextTools } from "./src/index.js";

const manifest = buildLocalToolManifest([
  {
    name: "knowledge-retriever",
    source_path: "tools/knowledge-retriever/src/index.ts",
    description: "Search curated product knowledge and return cited chunks.",
    side_effect: "read",
    input_schema: { type: "object" },
    output_schema: { type: "object" },
    tags: ["retrieval"]
  }
]);

console.log(manifest.ready_for_context);
console.log(selectContextTools(manifest, 4).map((tool) => tool.name));
```

## Failure behavior

- Tool names must be unique kebab-case identifiers.
- `source_path` must be repo-relative under `tools/` and cannot contain traversal.
- Schemas are required by default for context-exposed tools.
- Economic tools must declare networks.
- Write, publish, admin, and economic tools must declare `dry_run_default: true` by default.

## Run

```bash
npx tsx tools/local-tool-manifest/examples/demo.ts
npm run test -- tools/local-tool-manifest
```

## Research used

`research/2026-05-16-nous-hermes.md` recommended an auto-discovery tool registry, but warned against hidden tool sprawl. This module keeps discovery inspectable by turning descriptors into a stable manifest with replayable validation issues.
