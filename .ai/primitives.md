# Primitive Contracts

Before editing a primitive, emit a primitive-readiness receipt in this exact shape so future agents can branch on ownership and safety instead of guessing from the module name:

```json
{
  "primitive_readiness_status": "ready",
  "primitive": "tool",
  "target_path": "tools/registry-scanner/",
  "request_shape": "add JSON-schema-lite input preflight to an existing registry-scanner tool",
  "primitive_scope_match": true,
  "handoff_target": null,
  "input_contract": "TypeScript contracts in src/index.ts plus JSON-schema-lite manifest preflight for invocation input",
  "output_contract": "schema-aware scan/brief/plan objects with stable preflight issue codes",
  "side_effects": ["manifest fetch over HTTPS"],
  "preflight_order": ["classify primitive", "validate input/output contracts", "inventory side effects", "load credentials", "call network", "write or spend"],
  "validation_before_side_effects": true,
  "side_effects_allowed": false,
  "receipt_fields": ["primitive", "target_path", "input_hash", "status", "side_effects_allowed", "timestamp"],
  "ownership_reason": "the request changes an isolated typed capability module, not endpoint routing or soul policy",
  "verification_commands": ["npm run test -- tools/registry-scanner"],
  "blocker_reason": null
}
```

Set `primitive_readiness_status` to `"blocked"`, keep `side_effects_allowed` false, keep `validation_before_side_effects` true, set `primitive_scope_match` false, name `handoff_target` when another layer owns the work, and fill `blocker_reason` before implementation when the primitive boundary is ambiguous, the request is really an endpoint/example/soul/product change, input/output contracts are missing, side effects are not inventoried, a primitive would load credentials/call a network/write state before validation, receipt fields are not named, or no focused verification command exists.

## Soul

- Input: markdown with validated frontmatter.
- Output: behavior policy for an implementation.
- Side effects: none.
- Failure: invalid frontmatter fails `npm run validate-souls`.

## Tool

- Input: Zod or TypeScript schema.
- Output: structured schema-validated object.
- Side effects: isolated to the tool.
- Failure: typed error plus observability event.

## Endpoint

- Input: HTTP or local request object.
- Output: structured response.
- Side effects: calls tools, writes traces, may receive payment.
- Failure: no tool execution before input/payment validation.

## Memory

- Input: typed records, transcripts, recall text.
- Output: JSON records and recall results.
- Side effects: local SQLite/Map writes.
- Failure: explicit errors for missing directories, corrupt DB, invalid tags.

## Eval

- Input: soul path plus goldens.
- Output: score table, traces, cache records.
- Side effects: local JSONL/cache writes.
- Failure: non-zero exit on regressions or invalid goldens.

## Observability

- Input: cost, latency, error, tool, receipt, and optional span hierarchy events.
- Output: JSONL events and deterministic reports/audits.
- Side effects: local append-only files.
- Failure: surface sink write errors; span audits fail closed on orphan/cyclic parentage.
