# Examples Index

Working examples:

- `endpoints/examples/url-inspector/`: x402 endpoint demo.
- `endpoints/examples/url-inspector-with-memory/`: memory-backed URL inspector.
- `memory/examples/reflect-session.ts`: reflection pipeline demo.
- `tools/bankr/examples/dry-run-swap.ts`: Bankr dry-run receipt demo.

Optional scaffold templates:

- `research-agent`: research workflow.
- `x402-paid-agent`: paid endpoint workflow.
- `memory-agent`: memory-first workflow.
- `planner-agent`: planner/executor workflow.
- `trading-agent`: dry-run economic workflow.
- `watchdog-agent`: checkpointed monitor workflow.

Templates are executable structure examples. Use them when they speed up implementation, but natural-language task routing and primitive contracts remain the main workflow.

Before copying or extending an example, emit an example-selection receipt in this exact shape so the next agent can tell whether the chosen example is verified enough to reuse:

```json
{
  "example_selection_status": "ready",
  "requested_capabilities": ["memory", "x402-paid", "Base-native"],
  "candidate_examples_checked": ["endpoints/examples/url-inspector-with-memory", "tools/bankr/examples/dry-run-swap.ts"],
  "selected_example": "endpoints/examples/url-inspector-with-memory",
  "reuse_reason": "closest existing endpoint with memory lifecycle and replayable tests",
  "missing_capabilities": ["x402 payment gate"],
  "adaptation_plan": ["add x402 receipt boundary", "add unpaid/refusal golden", "add env docs for Base RPC"],
  "verification_command": "npm run test -- endpoints/examples/url-inspector-with-memory",
  "example_ready_to_copy": true,
  "blocker_reason": null
}
```

Set `example_selection_status` to `"blocked"`, `example_ready_to_copy` to `false`, and fill `blocker_reason` before copying when no candidate example was inspected, the selected example lacks README/env/test/eval/observability coverage, the verification command is unknown or failing, or `missing_capabilities` would require live money/social/write behavior without a dry-run receipt first. If no existing example fits, keep the receipt blocked until `.ai/task-routing.md` explains why a new example is safer than extending the nearest one.

When adding an example, include README, env docs, tests, evals, observability, and reproduction commands.
