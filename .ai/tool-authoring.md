# Tool Authoring

Tool module shape:

```text
tools/<tool-name>/
├── README.md
├── src/index.ts
├── src/<tool>.test.ts
└── examples/
```

Before editing or creating a tool, emit a tool-authoring receipt in this exact shape so another agent can branch on side-effect safety instead of reading prose:

```json
{
  "tool_authoring_status": "ready",
  "tool_name": "registry-scanner",
  "target_path": "tools/registry-scanner/",
  "inputs_schema": "Zod schema in src/index.ts",
  "outputs_schema": "schema-validated object with stable fields",
  "side_effects": [],
  "side_effects_allowed": false,
  "dry_run_default": true,
  "network_calls": ["manifest fetch over HTTPS"],
  "credentials_required": [],
  "preflight_order": ["parse arguments", "validate schemas", "load credentials", "call network", "write or spend"],
  "credentials_or_network_before_validation": false,
  "argument_validation": {
    "unknown_flags_rejected": true,
    "missing_values_rejected": true,
    "numeric_parsing": "full-string finite numbers only",
    "invalid_input_probes": ["--limit 2abc", "--budget Infinity", "--cursor --json"]
  },
  "api_validation": {
    "unknown_properties_rejected": true,
    "blank_strings_rejected": true,
    "unsupported_enums_rejected": true,
    "ambiguous_defaults_documented": true,
    "api_invalid_input_probes": ["extra property", "blank required string", "unsupported network enum"]
  },
  "transport_validation": {
    "applies_to": ["cli", "http", "mcp"],
    "unknown_methods_rejected": true,
    "malformed_json_rejected": true,
    "method_allowlist_named": true,
    "transport_invalid_input_probes": ["unknown MCP method", "malformed JSON body", "HTTP method not in allowlist"]
  },
  "economic_action_authorization": {
    "required_for": ["x402 payment", "paid API call", "wallet spend", "swap", "registration fee"],
    "spend_cap_declared": true,
    "payer_or_signer_source_declared": true,
    "authorization_receipt_required_before_live_call": true,
    "live_call_before_payment_or_cap_check_allowed": false,
    "idempotency_key_required": true,
    "economic_invalid_input_probes": ["missing spend cap", "unknown payer", "payment after tool call", "no idempotency key"]
  },
  "observability_events": ["latency", "error"],
  "local_tool_manifest": {
    "required_for_discoverable_tools": true,
    "manifest_path": "tools/registry-scanner/tool.manifest.json",
    "manifest_id_stable": true,
    "safe_context_fields_only": true,
    "descriptor_inputs_match_schema": true,
    "side_effect_classes_declared": true,
    "manifest_validation_command": "npm run test -- tools/local-tool-manifest"
  },
  "receipt_fields": ["tool", "input_hash", "status", "timestamp"],
  "receipt_redaction": {
    "raw_prompt_or_secret_fields_allowed": false,
    "forbidden_fields": ["authorization", "api_key", "private_key", "payment_header", "raw_prompt", "secret_env"],
    "allowed_payload_shapes": ["input_hash", "stable enum", "bucketed amount", "error code"]
  },
  "mock_test_command": "npm run test -- tools/registry-scanner",
  "live_test_command": null,
  "blocker_reason": null
}
```

Set `tool_authoring_status` to `"blocked"`, keep `side_effects_allowed` false, keep `credentials_or_network_before_validation` false, keep `receipt_redaction.raw_prompt_or_secret_fields_allowed` false, keep `economic_action_authorization.live_call_before_payment_or_cap_check_allowed` false, and fill `blocker_reason` before any implementation work when the requested tool lacks a stable input/output schema, accepts ambiguous or permissively parsed CLI or API arguments, accepts unknown API object properties, accepts unknown MCP/HTTP methods or malformed transport payloads, would touch money/social/write APIs without dry-run first, needs credentials that are unavailable, has no mocked test path, cannot validate inputs before credential loading/network/write side effects, would persist raw prompts, authorization headers, API keys, payment headers, private keys, or secret environment values in receipts/telemetry, or can make an x402, paid API, wallet, swap, or registration call before a spend cap, payer/signer source, authorization receipt, and idempotency key are named. For a tool that should be discoverable by local agents, keep the receipt blocked until `local_tool_manifest` names a stable manifest path, confirms context-safe descriptor fields, declares side-effect classes, proves descriptor inputs match the executable schema, and names the manifest validation command; do not claim local-tool discovery from a README alone. Only set `side_effects_allowed` true for a live execution path after dry-run receipts, caps/allowlists, idempotency, credential boundaries, strict argument-validation, API-validation, transport-validation, economic-action authorization probes, receipt redaction, and receipt persistence are named in the receipt.

Contracts:

- Inputs: Zod schemas or strict TypeScript interfaces, plus fail-closed CLI/API argument validation before credentials, network, or write side effects.
- API schemas: reject unknown object properties, blank required strings, unsupported enum/network values, and ambiguous defaults before constructing credentials, network clients, or write plans.
- Transport schemas: reject unknown MCP methods, malformed JSON bodies, unsupported HTTP methods, and unallowlisted routes before dispatching a handler or loading credentials.
- Local discovery manifests: for tools intended to be found by local agents, include a stable manifest path, context-safe descriptor fields, declared side-effect classes, schema-aligned inputs, and a validation command before claiming discoverability.
- Outputs: schema-validated objects.
- Side effects: isolated and documented.
- Economic actions: for x402, paid API, wallet, swap, or registration paths, prove spend cap, payer/signer source, authorization receipt, and idempotency before any live call.
- Observability: emit latency and errors; emit cost/receipt when relevant.
- Failure: typed errors with actionable messages.
- Tests: unit tests with mocked network; integration tests gated by env.
- Validation probes: reject unknown flags, blank/missing values, partial integers/decimals, non-finite numbers, extra positionals, inverted ranges, and unsupported networks before auth/API work.

Financial tools:

- Dry-run default.
- Explicit live flag.
- Spending cap.
- Network allowlist.
- Idempotency key.
- Receipt logging.
