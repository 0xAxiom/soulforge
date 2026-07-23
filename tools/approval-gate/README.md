# approval-gate

Human-in-the-loop pipeline gating for SoulForge agents.

Implements the four-function gate contract that ensures no pipeline step executes after a gate without an explicit human decision — approve, reject, or revise.

## Why

Agents that send emails, publish content, or trigger irreversible actions must not proceed on silence, timeouts, or informal signals. This module enforces that boundary deterministically: no model calls, no external APIs, no inference from context.

## API

```typescript
import {
  validatePipeline,
  declarePipeline,
  pauseAtGate,
  recordDecision,
  refuseInference,
} from "./tools/approval-gate/src/index.js";
```

### `validatePipeline(pipeline: Pipeline): PipelineValidationResult`

Run before declaration or execution. Returns structured issue codes for unsafe gate graphs: duplicate step IDs, missing gate options, approve/revise routes that point at unknown or ambiguous steps, self-routing gates, and review-field defaults. `declarePipeline()` calls this internally and fails closed on validation errors.

### `declarePipeline(pipeline: Pipeline): DeclarationResult | ApprovalGateError`

Call once before any step runs. Returns a formatted declaration listing all steps, marking gate positions, printing gate options and consequences, showing the handoff record schema, and carrying the validation report. Agents must emit this to the user before execution begins.

### `pauseAtGate(gate: PipelineStep, checkpoint: Record<string, unknown>): GatePauseResult | ApprovalGateError`

Call when the pipeline reaches a gate step. Extracts the review payload field from `checkpoint` (dot-notation path), emits a formatted pause message, and returns an updated `HandoffRecord` with `status: "paused"`.

### `recordDecision(decision: GateDecision, gate: PipelineStep, checkpoint: Record<string, unknown>): GateDecisionResult | ApprovalGateError`

Records an explicit gate decision and routes accordingly:

| Decision | Action | Side effect |
|----------|--------|-------------|
| `approve` | `resume` | Returns `nextStepId`, carries checkpoint forward |
| `reject` | `halt` | Pipeline stops; draft discarded |
| `revise` | `revise` | Returns `reviseStepId` to re-run with optional note |

### `refuseInference(gate, checkpoint, inferenceReason?): RefusalResult`

Refuse to proceed when non-explicit input arrives at a paused gate (timeout, silence, third-party assessment). Always returns `ok: false` with a formatted refusal message re-surfacing the gate options.

## Pipeline definition

```typescript
const pipeline: Pipeline = {
  name: "sales-report-email",
  steps: [
    { id: "fetch-report", type: "automated" },
    { id: "draft-email",  type: "automated" },
    {
      id: "review-draft",
      type: "gate",
      reviewsField: "data.draft",        // dot-path into checkpoint
      gateOptions: {
        approveNextStep:      "send-email",
        approvesConsequence:  "send",
        rejectConsequence:    "halt",
        reviseRerunsStep:     "draft-email",
        reviseConsequence:    "re-run draft-email with note",
      },
    },
    { id: "send-email", type: "automated" },
  ],
};
```

## Run the example

```bash
npx tsx tools/approval-gate/examples/sales-report-email.ts
```

## Run the tests

```bash
npm run test -- tools/approval-gate
```

## Handoff record schema

```typescript
{
  step: string;
  status: "ok" | "paused" | "failed";
  draft?: string;
  gate_decision?: {
    decision: "approve" | "reject" | "revise";
    decided_by: string;
    decided_at: string;
    note?: string;
  };
}
```

## Key properties

- **No model calls.** Deterministic given same inputs.
- **No re-runs on resume.** Approved pipelines carry checkpoint data forward; prior steps do not re-execute.
- **Routes validate before execution.** Gate approve/revise destinations must resolve to unique declared step IDs before the pipeline can be declared.
- **Silence is not approval.** `refuseInference` must be called for any non-decision input at a paused gate.
- **Audit trail.** Every gate decision is embedded in the handoff record.
