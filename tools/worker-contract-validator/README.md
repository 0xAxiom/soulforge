# tools/worker-contract-validator

Validates that a worker or specialist soul can be dispatched safely by an orchestrator. It turns the soul's `# Signature` markdown tables into a typed contract and reports fail-closed issues before a manager routes work to the specialist.

No model calls. No network. Deterministic given the same soul markdown.

## Why

CrewAI's role/goal/backstory pattern makes workers easy to name, but production dispatch needs more than a role string: a manager must know what payload a specialist accepts and what shape it returns. SoulForge keeps that contract in the soul document. This validator makes the contract executable.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `validateWorkerContract` | path to a soul markdown file, optional requirements | `WorkerContractResult` with parsed inputs/outputs and issues | File read only | Deterministic given same soul |
| `inspectWorkerContract` | raw soul markdown, source label, optional requirements | `WorkerContract` | None | Deterministic pure function |
| `validateWorkerDispatchPayload` | parsed `WorkerContract` plus candidate dispatch payload | `WorkerPayloadValidationReport` with missing, unknown, and simple type issues | None | Deterministic pure function |

## API

```ts
import { validateWorkerContract, validateWorkerDispatchPayload, formatWorkerContract } from "./tools/worker-contract-validator/src/index.js";

const result = validateWorkerContract({
  soulPath: "souls/examples/role-specialist-soul.md",
});

if (!result.ok) throw new Error(result.error);
if (!result.contract.dispatch_ready) {
  console.error(result.contract.issues);
}

console.log(formatWorkerContract(result.contract));

const payloadReport = validateWorkerDispatchPayload(result.contract, {
  task_id: "dispatch-1",
  topic: "x402 receipts",
  depth: "deep",
});
if (!payloadReport.passed) {
  console.error(payloadReport.issues);
}
```

## What it checks

- frontmatter has `name` and `version`
- `# Signature` section exists
- input and output markdown tables exist
- tables include name/type columns
- at least one input and output field is declared
- duplicate input/output names fail closed
- worker/hierarchical souls require `task_id` input and should echo `task_id` output for correlation
- optional `requireWorkerTag` enforces worker/specialist/hierarchical tags
- dispatch payloads are objects with declared inputs only
- required inputs are present before orchestrator dispatch
- simple declared types (`string`, `number`, `integer`, `boolean`, arrays, objects, and string literal unions) match payload values

## Expected signature table shapes

Both direct table labels and `**Inputs**` / `**Outputs**` headings are accepted:

```md
# Signature

| Input | Type | Required | Description |
|---|---|---|---|
| task_id | string | yes | Dispatch correlation id |
| topic | string | yes | Topic to research |

| Output | Type | Description |
|---|---|---|
| task_id | string | Echoed input id |
| findings | string | Result payload |
```

## Demo

```sh
npx tsx tools/worker-contract-validator/examples/demo.ts
```

## Verification

```sh
npm run test -- tools/worker-contract-validator
npm run typecheck
npm run build
```

## Relationship to other primitives

- **`souls/examples/role-specialist-soul.md`** — reference worker soul this validator can inspect.
- **`tools/handoff-router`** — can use the validated contract before producing a specialist briefing.
- **`tools/workflow-validator`** — validates deterministic workflow wiring; this validates the soul-level dispatch interface.
- **`observability/`** — `task_id` correlation makes worker events traceable across orchestrator dispatches.
