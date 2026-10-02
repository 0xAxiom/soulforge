import { validateSockets } from "../src/index.js";
import type { TypedStepDefinition } from "../src/index.js";

const noop = (data: Record<string, unknown>): Promise<Record<string, unknown>> => Promise.resolve(data);

const steps: TypedStepDefinition[] = [
  {
    name: "fetch-documents",
    output_event_type: "documents.fetched",
    run: noop,
    output_schema: {
      properties: {
        documents: { type: "array", items: { type: "string" }, description: "Raw retrieved document excerpts" }
      }
    }
  },
  {
    name: "score-documents",
    output_event_type: "documents.scored",
    run: noop,
    input_schema: {
      properties: {
        documents: { type: "array", items: { type: "string" } },
        run_label: { type: "string" }
      },
      required: ["documents"]
    },
    output_schema: {
      properties: {
        scores: { type: "array", items: { type: "number" } },
        route: { type: "string", enum: ["draft", "publish"], description: "Invalid on purpose for downstream literal contract" },
        embedding: { type: "vector", description: "Invalid on purpose: schemas must use portable JSON Schema types" }
      }
    }
  },
  {
    name: "publish-summary",
    output_event_type: "summary.ready",
    run: noop,
    input_schema: {
      properties: {
        scores: { type: "string" },
        route: { type: "string", enum: ["summarize", "refuse"] }
      },
      required: ["scores", "route"]
    }
  }
];

const result = validateSockets(steps);

console.log(
  JSON.stringify(
    {
      valid: result.valid,
      issue_count: result.issues.length,
      issues: result.issues.map((issue) => ({
        kind: issue.kind,
        code: issue.code,
        step_name: issue.step_name,
        key: issue.key,
        expected_type: issue.expected_type,
        actual_type: issue.actual_type
      })),
      final_keys: [...result.final_provided_keys].sort()
    },
    null,
    2
  )
);
