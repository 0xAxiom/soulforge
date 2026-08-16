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
  "observability_events": ["latency", "error"],
  "receipt_fields": ["tool", "input_hash", "status", "timestamp"],
  "mock_test_command": "npm run test -- tools/registry-scanner",
  "live_test_command": null,
  "blocker_reason": null
}
```

Set `tool_authoring_status` to `"blocked"`, keep `side_effects_allowed` false, keep `credentials_or_network_before_validation` false, and fill `blocker_reason` before any implementation work when the requested tool lacks a stable input/output schema, accepts ambiguous or permissively parsed arguments, would touch money/social/write APIs without dry-run first, needs credentials that are unavailable, has no mocked test path, or cannot validate inputs before credential loading/network/write side effects. Only set `side_effects_allowed` true for a live execution path after dry-run receipts, caps/allowlists, idempotency, credential boundaries, strict argument-validation probes, and receipt persistence are named in the receipt.

Contracts:

- Inputs: Zod schemas or strict TypeScript interfaces, plus fail-closed CLI/API argument validation before credentials, network, or write side effects.
- Outputs: schema-validated objects.
- Side effects: isolated and documented.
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
