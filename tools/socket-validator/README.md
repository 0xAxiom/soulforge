# tools/socket-validator

Build-time socket compatibility validation for typed workflow steps.

Implements the Haystack "socket validation" insight from `research/2026-05-28-haystack.md`:

> "Most type mismatches are detectable at wiring time (before execution): if tool A returns `{ items: string[] }` and tool B expects `{ item: string }`, that mismatch can be caught when the workflow is assembled, not when it fails at 3am."

This extends `tools/workflow-validator` (structural checks) with type-level key compatibility checks between workflow steps. It now catches missing handoff keys, simple JSON Schema type mismatches (`string` vs `array`, plus `array<T>` item mismatches), finite `enum` / `const` literal mismatches, and malformed socket declarations (duplicate `required` keys, required keys not listed in `properties`, unsupported schema types, duplicate enum values, enum/const values outside their declared type) before a runner executes.

## Why

`WorkflowValidator` catches wiring errors like duplicate step names and invalid pipeline IDs. It does not check whether step B's required inputs will actually be produced by step A. That gap is this module.

`socket-validator` simulates the accumulated handoff as it grows across steps and checks — at assembly time — that every key listed as `required` in a step's `input_schema` was declared as an output by a prior step (or is in the caller-supplied `initial_keys`). When both sides declare simple schema types, it also checks `type` and `array` `items.type` compatibility.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `validateSockets` | typed step list, optional initial keys | `SocketValidationResult` with declaration, missing-key/type-mismatch issues and final key/schema maps | None | Deterministic — no I/O |
| `assertSocketsValid` | same | void or throws | None | Deterministic |

## Usage

### 1. Declare typed steps

```ts
import type { TypedStepDefinition } from "./tools/socket-validator/src/index.js";

const steps: TypedStepDefinition[] = [
  {
    name: "fetch-content",
    output_event_type: "fetch.done",
    run: async (data) => {
      const content = await fetchUrl(data["url"] as string);
      return { content };
    },
    output_schema: {
      properties: { content: { type: "string", description: "Raw page content" } }
    }
  },
  {
    name: "extract-keywords",
    output_event_type: "extract.done",
    run: async (data) => {
      const keywords = extractKeywords(data["content"] as string);
      return { keywords };
    },
    input_schema: {
      properties: { content: { type: "string" } },
      required: ["content"]      // → error if no prior step declares this
    },
    output_schema: {
      properties: { keywords: { type: "array", items: { type: "string" } } }
    }
  },
  {
    name: "summarize",
    output_event_type: "summarize.done",
    run: async (data) => {
      const summary = await summarize(data["content"] as string, data["keywords"] as string[]);
      return { summary };
    },
    input_schema: {
      properties: {
        content:  { type: "string" },
        keywords: { type: "array" },
        title:    { type: "string", description: "Optional page title" },  // warning if absent
        route:    { type: "string", enum: ["summarize", "refuse"] }        // producer enum/const must fit
      },
      required: ["content", "keywords"]
    }
  }
];
```

### 2. Validate before running

```ts
import { validateSockets, assertSocketsValid } from "./tools/socket-validator/src/index.js";

// Option A: inspect the result
const result = validateSockets(steps, ["url"]);
if (!result.valid) {
  for (const err of result.errors) {
    console.error(`[${err.code} @ ${err.step_name}] key="${err.key}" — ${err.message}`);
  }
  process.exit(1);
}
for (const warn of result.warnings) {
  console.warn(`[${warn.code} @ ${warn.step_name}] ${warn.message}`);
}

// Option B: throw on error
assertSocketsValid(steps, ["url"]); // throws SocketValidationError if invalid
```

### 3. Compose with WorkflowValidator

Run both: `WorkflowValidator` first (structural), then `validateSockets` (semantic).

```ts
import { WorkflowValidator } from "../workflow-validator/src/index.js";
import { validateSockets } from "../socket-validator/src/index.js";

const def = { pipelineId: "my-pipeline", steps };

const structural = new WorkflowValidator().validate(def);
if (!structural.valid) {
  structural.errors.forEach(e => console.error(`[STRUCTURAL ${e.code}] ${e.message}`));
  process.exit(1);
}

const sockets = validateSockets(steps, ["url"]);
if (!sockets.valid) {
  sockets.errors.forEach(e => console.error(`[SOCKET ${e.code} @ ${e.step_name}] ${e.message}`));
  process.exit(1);
}

// Safe to run
await runner.run(def, { checkpointDir: ".checkpoints" });
```

## Issue codes

| Code | Kind | Meaning |
| --- | --- | --- |
| `MISSING_INPUT_KEY` | error | A step's `required` key was not produced by any prior step |
| `OPTIONAL_INPUT_KEY_MISSING` | warning | An optional `properties` key was not produced by any prior step |
| `REQUIRED_INPUT_TYPE_MISMATCH` | error | A required input key exists, but its declared consumer type conflicts with the upstream output type |
| `OPTIONAL_INPUT_TYPE_MISMATCH` | warning | An optional input key exists, but its declared consumer type conflicts with the upstream output type |
| `OUTPUT_SHADOWS_EXISTING_KEY` | warning | A step writes a key that already exists in the accumulated handoff |
| `DUPLICATE_REQUIRED_KEY` | error | A schema repeats the same `required` key |
| `REQUIRED_KEY_NOT_DECLARED` | error | A schema lists a required key that is absent from `properties` |
| `UNSUPPORTED_SCHEMA_TYPE` | error | A property declares a non-portable type outside `string`, `number`, `integer`, `boolean`, `object`, `array`, `null` |
| `UNSUPPORTED_ARRAY_ITEM_TYPE` | error | An array property declares an unsupported `items.type` |
| `DUPLICATE_ENUM_VALUE` | error | A property repeats the same `enum` literal value |
| `ENUM_VALUE_TYPE_MISMATCH` | error | A property `enum` contains a value outside the declared primitive `type` |
| `CONST_TYPE_MISMATCH` | error | A property `const` value is outside the declared primitive `type` |

## TypedStepDefinition

```ts
interface TypedStepDefinition extends WorkflowStepDefinition {
  readonly input_schema?: {
    readonly properties?: Record<string, { type?: string; description?: string; items?: { type?: string }; const?: string | number | boolean | null; enum?: readonly (string | number | boolean | null)[] }>;
    readonly required?: readonly string[];
  };
  readonly output_schema?: {
    readonly properties?: Record<string, { type?: string; description?: string; items?: { type?: string }; const?: string | number | boolean | null; enum?: readonly (string | number | boolean | null)[] }>;
  };
}
```

Both schemas are optional. Steps without schemas generate no issues and add no keys to the provided set. You can annotate incrementally — start with the steps that have known wiring bugs and add schemas over time.

## Relationship to state-schema-validator

`state-schema-validator` validates a runtime state object against a soul's `state_schema` frontmatter declaration — it checks what a running agent _wrote_ vs what the soul _declared_. `socket-validator` checks what a _workflow definition_ promises to produce vs what downstream steps require — it runs before any execution. Different layers, complementary.

## Run tests

```bash
npm test -- socket-validator
npx tsx tools/socket-validator/examples/demo.ts
```

The demo prints a deterministic receipt that includes one optional missing-key warning, two required type-mismatch errors (including one enum/const literal contract), and one unsupported schema-type error; no workflow step is executed.
