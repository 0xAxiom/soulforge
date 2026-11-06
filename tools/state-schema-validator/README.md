# tools/state-schema-validator

Runtime state validation for soulforge agents with `state_schema` frontmatter declarations.

Implements the **Typed State Schema** pattern from `docs/ARCHITECTURE.md` (§ "Typed State Schema"), informed by Haystack's `state_schema` agent contract (`research/2026-05-28-haystack.md`).

## Why

Soulforge souls use `state_keys_written` to name the keys they write — enough for auditing, not enough for validation. `state_schema` extends this with declared types. This module validates runtime state objects against those declarations, surfacing:

- Missing required keys before execution proceeds
- Type mismatches (string written where number expected)
- Undeclared keys that signal an unplanned write
- Coverage gaps (declared keys never written → dead code or missing tool call)

## Soul frontmatter

```yaml
---
name: research-agent
version: 0.1.0
state_schema:
  research_findings: string[]
  draft: string
  fact_check_report: "{ passed: boolean, issues: string[] }"
  stage_log: "{ stage: string, status: string, error?: string }[]"
  attempt_count: number
  completed?: boolean
---
```

Optional keys use `?` suffix. Complex object shapes are quoted strings. Inline object shapes are validated one level deep, including primitive arrays and optional fields. Nested object values are checked as objects; recursive structural validation is intentionally out of scope.

## API

```ts
import {
  parseSoulStateSchema,       // load state_schema from a .md file
  parseStateSchemaFromMarkdown, // parse from raw string
  validateState,              // validate a state object against schema
  validateStateFromSoul,      // one-shot: parse + validate from soul file
  checkCoverage,              // which declared keys were/weren't written
  checkType,                  // test a single value against a type string
  validateInlineShape,        // inspect first-level object shape mismatches
  compareStateSchemas,        // classify changes before resuming old state
} from "./tools/state-schema-validator/src/index.js";
```

### Check schema evolution

```ts
const compatibility = compareStateSchemas(previousSchema, nextSchema);
if (!compatibility.compatible) {
  throw new Error(compatibility.breakingChanges.map((change) => change.message).join("; "));
}
```

The comparison is conservative: type changes, required-key additions/removals, and optional-to-required changes are breaking. Adding an optional key or making a required key optional is compatible. Use this before deploying a new soul against persisted snapshots.

### Validate a state object

```ts
const schema = parseSoulStateSchema("souls/my-agent-soul.md");
if (!schema) throw new Error("No state_schema found");

const result = validateState(myStateObject, schema);
if (!result.valid) {
  result.errors.forEach(e => console.error(`[${e.code}] ${e.message}`));
}
```

### One-shot convenience

```ts
const result = validateStateFromSoul("souls/my-agent-soul.md", myStateObject);
if (!result.schemaFound) {
  console.warn("Soul has no state_schema — skipping validation");
} else if (!result.valid) {
  result.errors.forEach(e => console.error(`[${e.code}] ${e.message}`));
}
```

### Coverage check (post-run)

```ts
// After a run, collect all state keys that were ever written
const observedWrites = ["research_findings", "draft", "attempt_count"];
const coverage = checkCoverage(schema, observedWrites);
if (!coverage.fullCoverage) {
  console.warn("Required keys never written:", [...coverage.missing]);
}
```

## Error codes

| Code | Kind | Meaning |
| --- | --- | --- |
| `MISSING_REQUIRED_KEY` | error | A non-optional declared key is absent from state |
| `TYPE_MISMATCH` | error | A present key's value does not match the declared type |
| `SHAPE_MISSING_REQUIRED_FIELD` | error | Inline object shape is missing a required field |
| `SHAPE_FIELD_TYPE_MISMATCH` | error | Inline object shape field has the wrong primitive type |
| `UNDECLARED_KEY` | warning | State contains a key not listed in state_schema |

## Supported type strings

| Type string | Validates as |
| --- | --- |
| `string` | `typeof v === "string"` |
| `number` | `typeof v === "number"` |
| `boolean` | `typeof v === "boolean"` |
| `null` | `v === null` |
| `unknown` / `any` | always passes |
| `string[]` | array where every element is a string |
| `number[]` / `boolean[]` | array where every element matches element type |
| `object` / `{ ... }` | non-null, non-array object; inline shapes validate first-level fields |
| `{ ... }[]` | array (element shapes not validated) |
| `A \| B` | passes if value matches either A or B |

Inline shape example:

```ts
checkType(
  { passed: true, issues: [] },
  "{ passed: boolean, issues: string[], reviewer?: string }"
); // true
```

## Demo

```sh
tsx tools/state-schema-validator/examples/demo.ts
```

## Relationship to other primitives

- **`eval/`** — the eval harness can call `checkCoverage` after a golden run to assert that every declared key was written at least once.
- **`observability/`** — pair with state write events to build live coverage tracking.
- **`workflow-validator`** — validates pipeline wiring at definition time; this module validates state shape at runtime.
