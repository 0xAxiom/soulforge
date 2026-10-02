import { describe, it, expect } from "vitest";
import {
  validateSockets,
  assertSocketsValid,
  SocketValidationError
} from "./src/index.js";
import type { TypedStepDefinition } from "./src/index.js";

const noop = (data: Record<string, unknown>): Promise<Record<string, unknown>> => Promise.resolve(data);

// ---------------------------------------------------------------------------
// validateSockets
// ---------------------------------------------------------------------------

describe("validateSockets — no schemas", () => {
  it("returns valid when no steps have schemas", () => {
    const steps: TypedStepDefinition[] = [
      { name: "a", output_event_type: "a.done", run: noop },
      { name: "b", output_event_type: "b.done", run: noop }
    ];
    const r = validateSockets(steps);
    expect(r.valid).toBe(true);
    expect(r.issues).toHaveLength(0);
  });

  it("returns valid for empty step list", () => {
    const r = validateSockets([]);
    expect(r.valid).toBe(true);
    expect(r.issues).toHaveLength(0);
  });
});

describe("validateSockets — required key checks", () => {
  it("passes when required key is provided by a prior step", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "fetch",
        output_event_type: "fetch.done",
        run: noop,
        output_schema: { properties: { content: { type: "string" } } }
      },
      {
        name: "summarize",
        output_event_type: "summarize.done",
        run: noop,
        input_schema: {
          properties: { content: { type: "string" } },
          required: ["content"]
        }
      }
    ];
    const r = validateSockets(steps);
    expect(r.valid).toBe(true);
    expect(r.errors).toHaveLength(0);
  });

  it("errors when required key is not provided by any prior step", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "summarize",
        output_event_type: "summarize.done",
        run: noop,
        input_schema: { required: ["content"] }
      }
    ];
    const r = validateSockets(steps);
    expect(r.valid).toBe(false);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]?.code).toBe("MISSING_INPUT_KEY");
    expect(r.errors[0]?.key).toBe("content");
    expect(r.errors[0]?.step_name).toBe("summarize");
  });

  it("passes when required key is in initial_keys", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "process",
        output_event_type: "process.done",
        run: noop,
        input_schema: { required: ["url"] }
      }
    ];
    const r = validateSockets(steps, ["url"]);
    expect(r.valid).toBe(true);
  });

  it("accumulates errors for multiple missing keys", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "publish",
        output_event_type: "publish.done",
        run: noop,
        input_schema: {
          properties: { title: {}, body: {}, author: {} },
          required: ["title", "body", "author"]
        }
      }
    ];
    const r = validateSockets(steps);
    expect(r.valid).toBe(false);
    expect(r.errors).toHaveLength(3);
    const codes = r.errors.map((e) => e.code);
    expect(codes.every((c) => c === "MISSING_INPUT_KEY")).toBe(true);
  });

  it("keys accumulate across steps — step 3 can use step 1 outputs", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "step1",
        output_event_type: "step1.done",
        run: noop,
        output_schema: { properties: { raw: { type: "string" } } }
      },
      {
        name: "step2",
        output_event_type: "step2.done",
        run: noop,
        output_schema: { properties: { processed: { type: "string" } } }
      },
      {
        name: "step3",
        output_event_type: "step3.done",
        run: noop,
        input_schema: { required: ["raw", "processed"] }
      }
    ];
    const r = validateSockets(steps);
    expect(r.valid).toBe(true);
  });
});

describe("validateSockets — optional input warnings", () => {
  it("warns on optional property not yet in handoff", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "step-a",
        output_event_type: "a.done",
        run: noop,
        input_schema: { properties: { hint: { type: "string" } } }
      }
    ];
    const r = validateSockets(steps);
    expect(r.valid).toBe(true); // warnings don't fail
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]?.code).toBe("OPTIONAL_INPUT_KEY_MISSING");
    expect(r.warnings[0]?.key).toBe("hint");
  });

  it("does NOT warn on optional property that is in a prior step's output", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "step-a",
        output_event_type: "a.done",
        run: noop,
        output_schema: { properties: { hint: { type: "string" } } }
      },
      {
        name: "step-b",
        output_event_type: "b.done",
        run: noop,
        input_schema: { properties: { hint: { type: "string" } } }
      }
    ];
    const r = validateSockets(steps);
    expect(r.valid).toBe(true);
    expect(r.warnings).toHaveLength(0);
  });

  it("does NOT warn on optional property in initial_keys", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "step-a",
        output_event_type: "a.done",
        run: noop,
        input_schema: { properties: { context: { type: "string" } } }
      }
    ];
    const r = validateSockets(steps, ["context"]);
    expect(r.valid).toBe(true);
    expect(r.warnings).toHaveLength(0);
  });
});

describe("validateSockets — shadow write warnings", () => {
  it("warns when a step overwrites an existing handoff key", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "step-a",
        output_event_type: "a.done",
        run: noop,
        output_schema: { properties: { result: { type: "string" } } }
      },
      {
        name: "step-b",
        output_event_type: "b.done",
        run: noop,
        output_schema: { properties: { result: { type: "string" } } }
      }
    ];
    const r = validateSockets(steps);
    expect(r.valid).toBe(true);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]?.code).toBe("OUTPUT_SHADOWS_EXISTING_KEY");
    expect(r.warnings[0]?.key).toBe("result");
    expect(r.warnings[0]?.step_name).toBe("step-b");
  });

  it("warns when a step overwrites an initial_key", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "step-a",
        output_event_type: "a.done",
        run: noop,
        output_schema: { properties: { url: { type: "string" } } }
      }
    ];
    const r = validateSockets(steps, ["url"]);
    expect(r.valid).toBe(true);
    expect(r.warnings.some((w) => w.code === "OUTPUT_SHADOWS_EXISTING_KEY" && w.key === "url")).toBe(true);
  });
});

describe("validateSockets — final_provided_keys", () => {
  it("includes initial_keys in final_provided_keys", () => {
    const r = validateSockets([], ["seed"]);
    expect(r.final_provided_keys.has("seed")).toBe(true);
  });

  it("accumulates output_schema keys into final_provided_keys", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "step-a",
        output_event_type: "a.done",
        run: noop,
        output_schema: { properties: { foo: {}, bar: {} } }
      }
    ];
    const r = validateSockets(steps);
    expect(r.final_provided_keys.has("foo")).toBe(true);
    expect(r.final_provided_keys.has("bar")).toBe(true);
  });
});

describe("validateSockets — type compatibility", () => {
  it("errors when a required input type conflicts with the upstream output type", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "collect-items",
        output_event_type: "items.done",
        run: noop,
        output_schema: { properties: { items: { type: "array", items: { type: "string" } } } }
      },
      {
        name: "score-item",
        output_event_type: "score.done",
        run: noop,
        input_schema: {
          properties: { items: { type: "string" } },
          required: ["items"]
        }
      }
    ];

    const r = validateSockets(steps);
    expect(r.valid).toBe(false);
    expect(r.errors[0]?.code).toBe("REQUIRED_INPUT_TYPE_MISMATCH");
    expect(r.errors[0]?.expected_type).toBe("string");
    expect(r.errors[0]?.actual_type).toBe("array<string>");
  });

  it("warns when an optional input type conflicts with the upstream output type", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "fetch-metrics",
        output_event_type: "metrics.done",
        run: noop,
        output_schema: { properties: { confidence: { type: "number" } } }
      },
      {
        name: "format-report",
        output_event_type: "report.done",
        run: noop,
        input_schema: { properties: { confidence: { type: "string" } } }
      }
    ];

    const r = validateSockets(steps);
    expect(r.valid).toBe(true);
    expect(r.warnings[0]?.code).toBe("OPTIONAL_INPUT_TYPE_MISMATCH");
    expect(r.warnings[0]?.expected_type).toBe("string");
    expect(r.warnings[0]?.actual_type).toBe("number");
  });

  it("passes through compatible array item types and exposes final schemas", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "extract-keywords",
        output_event_type: "keywords.done",
        run: noop,
        output_schema: { properties: { keywords: { type: "array", items: { type: "string" } } } }
      },
      {
        name: "summarize",
        output_event_type: "summary.done",
        run: noop,
        input_schema: {
          properties: { keywords: { type: "array", items: { type: "string" } } },
          required: ["keywords"]
        }
      }
    ];

    const r = validateSockets(steps);
    expect(r.valid).toBe(true);
    expect(r.errors).toHaveLength(0);
    expect(r.final_provided_schemas.get("keywords")?.items?.type).toBe("string");
  });

  it("passes when an upstream const satisfies a downstream enum constraint", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "classify",
        output_event_type: "classify.done",
        run: noop,
        output_schema: { properties: { route: { type: "string", const: "summarize" } } }
      },
      {
        name: "dispatch",
        output_event_type: "dispatch.done",
        run: noop,
        input_schema: {
          properties: { route: { type: "string", enum: ["summarize", "refuse"] } },
          required: ["route"]
        }
      }
    ];

    const r = validateSockets(steps);
    expect(r.valid).toBe(true);
    expect(r.errors).toHaveLength(0);
  });

  it("errors when a required input literal constraint excludes the upstream output", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "classify",
        output_event_type: "classify.done",
        run: noop,
        output_schema: { properties: { route: { type: "string", enum: ["draft", "publish"] } } }
      },
      {
        name: "dispatch",
        output_event_type: "dispatch.done",
        run: noop,
        input_schema: {
          properties: { route: { type: "string", enum: ["summarize", "refuse"] } },
          required: ["route"]
        }
      }
    ];

    const r = validateSockets(steps);
    expect(r.valid).toBe(false);
    expect(r.errors[0]?.code).toBe("REQUIRED_INPUT_TYPE_MISMATCH");
    expect(r.errors[0]?.expected_type).toBe('string:"summarize"|"refuse"');
    expect(r.errors[0]?.actual_type).toBe('string:"draft"|"publish"');
  });

  it("errors when a constrained input reads an unconstrained upstream value", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "classify",
        output_event_type: "classify.done",
        run: noop,
        output_schema: { properties: { route: { type: "string" } } }
      },
      {
        name: "dispatch",
        output_event_type: "dispatch.done",
        run: noop,
        input_schema: {
          properties: { route: { type: "string", const: "summarize" } },
          required: ["route"]
        }
      }
    ];

    const r = validateSockets(steps);
    expect(r.valid).toBe(false);
    expect(r.errors[0]?.code).toBe("REQUIRED_INPUT_TYPE_MISMATCH");
    expect(r.errors[0]?.expected_type).toBe('string:"summarize"');
    expect(r.errors[0]?.actual_type).toBe("string");
  });
});

describe("validateSockets — schema declaration hygiene", () => {
  it("errors when required keys are duplicated before execution", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "rank-documents",
        output_event_type: "documents.ranked",
        run: noop,
        input_schema: {
          properties: { documents: { type: "array", items: { type: "string" } } },
          required: ["documents", "documents"]
        }
      }
    ];

    const r = validateSockets(steps, ["documents"]);
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.code === "DUPLICATE_REQUIRED_KEY" && e.key === "documents")).toBe(true);
  });

  it("errors when a required key is omitted from declared properties", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "summarize",
        output_event_type: "summary.done",
        run: noop,
        input_schema: {
          properties: { content: { type: "string" } },
          required: ["content", "source_url"]
        }
      }
    ];

    const r = validateSockets(steps, ["content", "source_url"]);
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.code === "REQUIRED_KEY_NOT_DECLARED" && e.key === "source_url")).toBe(true);
  });

  it("errors on unsupported property and array item types", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "embed",
        output_event_type: "embedding.done",
        run: noop,
        output_schema: {
          properties: {
            embedding: { type: "vector" },
            chunks: { type: "array", items: { type: "Document" } }
          }
        }
      }
    ];

    const r = validateSockets(steps);
    expect(r.valid).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain("UNSUPPORTED_SCHEMA_TYPE");
    expect(r.errors.map((e) => e.code)).toContain("UNSUPPORTED_ARRAY_ITEM_TYPE");
  });

  it("errors on duplicate enum values and literal values outside declared types", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "route",
        output_event_type: "route.done",
        run: noop,
        output_schema: {
          properties: {
            mode: { type: "string", enum: ["fast", "fast", 7] },
            count: { type: "integer", const: 1.5 }
          }
        }
      }
    ];

    const r = validateSockets(steps);
    expect(r.valid).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain("DUPLICATE_ENUM_VALUE");
    expect(r.errors.map((e) => e.code)).toContain("ENUM_VALUE_TYPE_MISMATCH");
    expect(r.errors.map((e) => e.code)).toContain("CONST_TYPE_MISMATCH");
  });
});

// ---------------------------------------------------------------------------
// assertSocketsValid
// ---------------------------------------------------------------------------

describe("assertSocketsValid", () => {
  it("does not throw when valid", () => {
    expect(() => {
      assertSocketsValid([]);
    }).not.toThrow();
  });

  it("throws SocketValidationError when invalid", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "fail-step",
        output_event_type: "fail.done",
        run: noop,
        input_schema: { required: ["missing_key"] }
      }
    ];
    expect(() => {
      assertSocketsValid(steps);
    }).toThrow(SocketValidationError);
  });

  it("SocketValidationError exposes the result", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "fail-step",
        output_event_type: "fail.done",
        run: noop,
        input_schema: { required: ["missing"] }
      }
    ];
    let caught: SocketValidationError | null = null;
    try {
      assertSocketsValid(steps);
    } catch (e) {
      caught = e as SocketValidationError;
    }
    expect(caught).not.toBeNull();
    expect(caught?.result.valid).toBe(false);
    expect(caught?.result.errors).toHaveLength(1);
  });

  it("does not throw when there are only warnings", () => {
    const steps: TypedStepDefinition[] = [
      {
        name: "step-a",
        output_event_type: "a.done",
        run: noop,
        input_schema: { properties: { optional_hint: {} } } // warning, not error
      }
    ];
    expect(() => {
      assertSocketsValid(steps);
    }).not.toThrow();
  });
});
