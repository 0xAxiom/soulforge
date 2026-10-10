# AI Architecture Notes

Before changing architecture boundaries, module ownership, or cross-primitive data flow, emit an architecture-readiness receipt in this exact shape so another agent can block ambiguous rewrites before files move:

```json
{
  "architecture_ready_status": "ready",
  "change_scope": "tools/registry-scanner manifest preflight",
  "owned_layer": "tools",
  "neighbor_layers_touched": ["eval", "observability"],
  "module_boundary_change": false,
  "new_top_level_paths": [],
  "data_flow": ["input contract", "preflight validation", "manifest fetch", "typed receipt", "eval/observability event"],
  "output_contract": "stable typed receipt with status, issues, and replay fields",
  "side_effects": ["HTTPS manifest fetch"],
  "side_effect_order": ["validate input", "open receipt sink", "perform side effect", "persist final receipt", "flush before response"],
  "validation_before_side_effects": true,
  "receipt_persistence_before_side_effect_claim": true,
  "receipt_redaction": {
    "raw_prompt_or_secret_fields_allowed": false,
    "forbidden_fields": ["raw_prompt", "raw_untrusted_context", "authorization", "api_key", "payment_header", "private_key", "secret_env"],
    "allowed_payload_shapes": ["hash", "stable enum", "bucket", "error code", "relative path"]
  },
  "docs_to_update": ["nearest README", ".ai/repo-map.json when paths change"],
  "verification_commands": ["npm run test -- tools/registry-scanner"],
  "blocker_reason": null
}
```

Set `architecture_ready_status` to `"blocked"`, keep `receipt_redaction.raw_prompt_or_secret_fields_allowed` false, and fill `blocker_reason` before implementation when ownership is ambiguous, a request creates a new top-level path without updating `README.md`, `docs/ARCHITECTURE.md`, and `.ai/repo-map.json`, the output contract is missing, credentials/network/write/spend side effects would happen before validation, the receipt sink/final receipt/flush order is not explicit, receipts would persist raw prompts, raw untrusted context, authorization headers, API keys, payment headers, private keys, or secret environment values instead of hashes/buckets/stable enums/error codes/relative paths, or the change would claim a side effect completed before durable receipt persistence is named.

Implementation primitives:

- `souls/`: markdown-first behavior contracts.
- `tools/`: optional typed capability modules.
- `endpoints/`: outward API surfaces and examples.
- `memory/`: local short-term, long-term, recall, and reflection primitives.
- `eval/`: JSONL traces, goldens, scoring, diff, and cache.
- `observability/`: local JSONL cost, latency, error, model usage, tool, and receipt events.

Repo meta-layers:

- `.ai/`: machine-readable guidance for natural-language implementation.
- `generator/`: optional scaffold templates and structure examples.
- `docs/`: architecture and release docs.
- `research/`: implementation research notes.

Natural-language composition order:

```text
user request -> primitive routing -> neighboring examples -> soul policy -> typed tools -> memory -> endpoint -> eval -> observability
```

Financial composition:

```text
soul policy -> typed economic tool -> payment/cap boundary -> Base/Bankr -> receipt -> obs/eval/memory
```
