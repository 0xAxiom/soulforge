# Anti-patterns

Before approving a change that touches runtime shape, side effects, output contracts, or new top-level structure, emit an anti-pattern gate receipt in this exact shape so another agent can branch without reading prose:

```json
{
  "anti_pattern_gate_status": "pass",
  "change_scope": "tools/registry-scanner argument validation",
  "runtime_shape_change": false,
  "new_global_framework": false,
  "model_provider_hardcoded": false,
  "structured_output_contract": "Zod schema plus stable JSON receipt fields",
  "eval_goldens_status": "present",
  "observability_status": "present",
  "live_side_effects": [],
  "side_effect_guards": ["dry-run default", "caps", "idempotency", "receipt logging"],
  "untrusted_input_classified": true,
  "prompt_or_secret_redaction_status": "safe",
  "receipt_redaction": {
    "raw_prompt_or_secret_fields_allowed": false,
    "forbidden_fields": ["raw_prompt", "raw_untrusted_context", "authorization", "api_key", "private_key", "payment_header", "secret_env"],
    "allowed_payload_shapes": ["hash", "stable enum", "bucket", "error code", "relative path"]
  },
  "top_level_structure_change": false,
  "required_docs_updated": [],
  "blocker_reason": null
}
```

Set `anti_pattern_gate_status` to `"blocked"` and fill `blocker_reason` before implementation or merge when the change introduces a hidden runtime/container, hardcodes a model provider into a soul, returns unstructured output, lacks eval goldens for new behavior, lacks observability on a runtime path, expands into a god-agent/shared abstraction, enables live financial/social/write side effects without dry-run/caps/idempotency/receipts, persists raw prompts, raw untrusted context, authorization headers, API keys, payment headers, private keys, or secret env values in receipts/telemetry, leaves untrusted inputs unclassified before credentials/network/write/spend, uses an opaque generated soul format, or adds a top-level implementation folder without updating `CLAUDE.md`, `README.md`, `docs/ARCHITECTURE.md`, and `.ai/repo-map.json`.

Never:

- Add a hidden runtime, global container, or dependency injection framework.
- Hardcode model providers into soul files.
- Return unstructured tool output.
- Skip eval goldens for new agent behavior.
- Skip observability for runtime paths.
- Persist raw prompts, raw untrusted context, authorization headers, API keys, payment headers, private keys, or secret env values in receipts or telemetry; store hashes, stable enums, buckets, error codes, or relative paths instead.
- Move unrelated implementation into a giant shared abstraction.
- Add live financial execution without dry-run, caps, idempotency, and receipts.
- Use generated opaque soul formats.
- Add top-level implementation folders without updating `CLAUDE.md`, `README.md`, `docs/ARCHITECTURE.md`, and `.ai/repo-map.json`.

Prefer:

- Local modules over global frameworks.
- Zod contracts over freeform JSON.
- JSONL traces over hidden dashboards.
- Copyable examples over package lock-in.
- Small tool modules over god-agents.
