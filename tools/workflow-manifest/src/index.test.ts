import { describe, expect, it } from "vitest";
import type { WorkflowDefinition } from "../../workflow-runner/src/index.js";
import {
  createWorkflowManifest,
  diffWorkflowManifests,
  exportWorkflowManifestJson,
  parseWorkflowManifestJson
} from "./index.js";

const workflow: WorkflowDefinition = {
  pipelineId: "research-summary",
  steps: [
    {
      name: "fetch",
      output_event_type: "DocumentFetched",
      run: async () => ({ html: "<main>agent docs</main>" })
    },
    {
      name: "summarize",
      output_event_type: "DocumentSummarized",
      run: async (data) => ({ summary: String(data.html).toUpperCase() })
    }
  ]
};

describe("workflow manifest", () => {
  it("serializes workflow shape without embedding runnable source", () => {
    const manifest = createWorkflowManifest(workflow, {
      version: "1.2.3",
      generatedAt: "2026-10-07T12:00:00.000Z",
      annotations: {
        fetch: { outputKeys: ["html", "html"], description: "Fetch document HTML." },
        summarize: { inputKeys: ["html"], outputKeys: ["summary"] }
      }
    });

    expect(manifest.pipeline_id).toBe("research-summary");
    expect(manifest.version).toBe("1.2.3");
    expect(manifest.step_count).toBe(2);
    expect(manifest.steps[0]).toMatchObject({
      name: "fetch",
      index: 0,
      output_event_type: "DocumentFetched",
      output_keys: ["html"]
    });
    expect(manifest.steps[0]?.run_hash).toMatch(/^[a-f0-9]{64}$/u);
    expect(exportWorkflowManifestJson(manifest)).not.toContain("agent docs");
    expect(exportWorkflowManifestJson(manifest)).not.toContain("toUpperCase");
  });

  it("round-trips stable JSON manifests", () => {
    const manifest = createWorkflowManifest(workflow, { generatedAt: "2026-10-07T12:00:00.000Z" });
    const parsed = parseWorkflowManifestJson(exportWorkflowManifestJson(manifest));

    expect(parsed).toEqual(manifest);
  });

  it("diffs implementation drift separately from breaking socket drift", () => {
    const before = createWorkflowManifest(workflow, { version: "1.0.0", generatedAt: "2026-10-07T12:00:00.000Z" });
    const changedImplementation: WorkflowDefinition = {
      ...workflow,
      steps: [
        workflow.steps[0]!,
        {
          name: "summarize",
          output_event_type: "DocumentSummarized",
          run: async (data) => ({ summary: String(data.html).toLowerCase() })
        }
      ]
    };
    const after = createWorkflowManifest(changedImplementation, { version: "1.0.0", generatedAt: "2026-10-07T12:00:00.000Z" });

    const report = diffWorkflowManifests(before, after);

    expect(report.changed).toBe(true);
    expect(report.breaking).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(["run_hash_changed"]);
  });

  it("marks event-socket changes as breaking", () => {
    const before = createWorkflowManifest(workflow, { generatedAt: "2026-10-07T12:00:00.000Z" });
    const after = createWorkflowManifest(
      {
        ...workflow,
        steps: [
          workflow.steps[0]!,
          { ...workflow.steps[1]!, output_event_type: "SummaryReady" }
        ]
      },
      { generatedAt: "2026-10-07T12:00:00.000Z" }
    );

    const report = diffWorkflowManifests(before, after);

    expect(report.breaking).toBe(true);
    expect(report.issues.map((issue) => issue.code)).toContain("event_type_changed");
  });
});
