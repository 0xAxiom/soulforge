import type { WorkflowDefinition } from "../../workflow-runner/src/index.js";
import { createWorkflowManifest, diffWorkflowManifests, exportWorkflowManifestJson } from "../src/index.js";

const workflow: WorkflowDefinition = {
  pipelineId: "daily-research-summary",
  steps: [
    {
      name: "fetch-source",
      output_event_type: "SourceFetched",
      run: async () => ({ sourceText: "SoulForge favors copyable primitives." })
    },
    {
      name: "summarize-source",
      output_event_type: "SourceSummarized",
      run: async (data) => ({ summary: String(data.sourceText).slice(0, 80) })
    }
  ]
};

const annotations = {
  "fetch-source": {
    outputKeys: ["sourceText"],
    description: "Fetches source material."
  },
  "summarize-source": {
    inputKeys: ["sourceText"],
    outputKeys: ["summary"],
    description: "Produces a bounded summary."
  }
} as const;

const manifest = createWorkflowManifest(workflow, {
  version: "1.0.0",
  generatedAt: "2026-10-07T12:00:00.000Z",
  notes: "Demo manifest for a deterministic two-step workflow.",
  annotations
});

console.log(exportWorkflowManifestJson(manifest));

const changedManifest = createWorkflowManifest(
  {
    ...workflow,
    steps: [
      workflow.steps[0]!,
      {
        name: "summarize-source",
        output_event_type: "SourceSummarized",
        run: async (data) => ({ summary: `summary: ${String(data.sourceText).slice(0, 64)}` })
      }
    ]
  },
  { version: "1.0.0", generatedAt: "2026-10-07T12:00:00.000Z", annotations }
);

console.log(JSON.stringify(diffWorkflowManifests(manifest, changedManifest), null, 2));
