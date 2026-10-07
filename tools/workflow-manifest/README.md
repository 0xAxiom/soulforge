# tools/workflow-manifest/

Serializable workflow manifests for deterministic SoulForge pipelines.

`WorkflowDefinition` objects include executable `run` functions, so they cannot be safely checked into registries, copied into docs, or diffed as pure data. `workflow-manifest` converts a workflow into a data-only contract: pipeline id, version, ordered steps, event socket names, optional input/output key annotations, and SHA-256 hashes of each step implementation.

This implements the pipeline-serialization lesson from `research/2026-05-28-haystack.md` without turning SoulForge into a hidden runtime.

## What it does

- Exports a stable JSON manifest for a `WorkflowDefinition`
- Hashes step implementations without embedding source code
- Records `output_event_type` sockets so routing drift is visible
- Allows optional `inputKeys` / `outputKeys` annotations for review and registry surfaces
- Diffs two manifests and marks socket/shape changes as breaking while treating pure implementation hash drift as non-breaking

## Usage

```ts
import { createWorkflowManifest, exportWorkflowManifestJson } from "./tools/workflow-manifest/src/index.js";

const manifest = createWorkflowManifest(workflowDefinition, {
  version: "1.0.0",
  annotations: {
    fetch: { outputKeys: ["html"] },
    summarize: { inputKeys: ["html"], outputKeys: ["summary"] }
  }
});

console.log(exportWorkflowManifestJson(manifest));
```

## Diffing

```ts
import { diffWorkflowManifests } from "./tools/workflow-manifest/src/index.js";

const report = diffWorkflowManifests(previousManifest, nextManifest);
if (report.breaking) {
  throw new Error(report.issues.map((issue) => issue.detail).join("; "));
}
```

Breaking changes include pipeline id changes, step additions/removals, step renames, event socket changes, and input/output key contract changes. Implementation hash drift is reported as changed but not breaking.

## Run the demo

```bash
npx tsx tools/workflow-manifest/examples/demo.ts
```

## Run tests

```bash
npx vitest run tools/workflow-manifest/src/index.test.ts
```

## Files

| Path | Purpose |
| --- | --- |
| `src/index.ts` | Manifest creation, stable JSON export/parse, and manifest diffing |
| `src/index.test.ts` | Round-trip, redaction, and breaking-diff tests |
| `examples/demo.ts` | Runnable manifest export + diff example |
