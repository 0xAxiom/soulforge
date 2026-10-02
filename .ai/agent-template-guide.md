# Agent Template Guide

Templates are supporting scaffolds and executable examples. They are not the primary interface to SoulForge. The primary interface is a natural-language request to a coding agent that uses `.ai/`, docs, examples, and primitive contracts to create the right implementation.

Templates live in `generator/templates/<template-name>/template.json`.

Supported templates:

- `research-agent`
- `x402-paid-agent`
- `memory-agent`
- `planner-agent`
- `trading-agent`
- `watchdog-agent`

Optional command:

```bash
npx soulforge new my-agent --template research-agent
```

Generated structure:

```text
my-agent/
├── README.md
├── .env.example
├── package.json
├── soul.md
├── src/
│   ├── contracts.ts
│   ├── endpoint.ts
│   ├── tools.ts
│   ├── memory.ts
│   ├── observability.ts
│   ├── eval.ts
│   ├── index.ts
│   └── agent.test.ts
└── eval/goldens/
```

After generation, inspect the generated files, adapt the primitive contracts to the user's request, then run `npm install`, `npm run typecheck`, `npm run test`, and `npm run eval`.

Before treating a generated template as ready, emit a template-use receipt in this exact shape. This prevents the common failure mode where an untouched scaffold is reported as a finished agent:

```json
{
  "template_ready_status": "ready",
  "template_name": "research-agent",
  "generated_path": "my-agent/",
  "template_is_primary_interface": false,
  "implementation_claim_allowed": true,
  "requested_capabilities": ["memory", "x402 payments", "research citations"],
  "files_reviewed": ["soul.md", "src/contracts.ts", "src/endpoint.ts", "src/agent.test.ts"],
  "user_request_adaptations": ["added cited research output schema", "added unsupported-claim refusal golden"],
  "capability_evidence": [
    {
      "capability": "memory",
      "adapted_files": ["src/memory.ts", "src/agent.test.ts"],
      "verification": "npm run test proves recall uses the configured local memory lifecycle"
    },
    {
      "capability": "x402 payments",
      "adapted_files": ["src/endpoint.ts", ".env.example", "eval/goldens/payment-required.jsonl"],
      "verification": "npm run eval proves unpaid requests stop before live tool side effects"
    },
    {
      "capability": "research citations",
      "adapted_files": ["src/contracts.ts", "src/endpoint.ts", "eval/goldens/research-citation.jsonl"],
      "verification": "npm run eval proves unsupported claims are refused and cited claims include source URLs"
    }
  ],
  "scaffold_unmodified_files": [],
  "eval_goldens_status": "present",
  "readme_updated": true,
  "env_example_updated": true,
  "package_manifest_reviewed": true,
  "package_manager": "npm",
  "install_side_effects": ["npm dependency resolution", "lifecycle scripts disabled or reviewed"],
  "dependency_install_allowed": true,
  "live_side_effects": ["payment verification over x402"],
  "dry_run_receipts": ["eval/goldens/research-refusal.jsonl proves no live payment/write/social call"],
  "live_side_effects_allowed": false,
  "side_effect_blockers": [],
  "unchanged_scaffold_risk": "blocked until at least soul.md, contracts, tests, eval goldens, README, and env docs reflect the user's request and side-effect inventory",
  "verification_commands": ["npm run typecheck", "npm run test", "npm run eval"],
  "verification_results": [
    { "command": "npm run typecheck", "status": "passed", "evidence": "0 errors" },
    { "command": "npm run test", "status": "passed", "evidence": "agent tests passed" },
    { "command": "npm run eval", "status": "passed", "evidence": "goldens passed" }
  ],
  "blocker_reason": null,
  "blockers": []
}
```

Set `template_ready_status` to `"blocked"`, `implementation_claim_allowed` to `false`, `dependency_install_allowed` to `false`, `live_side_effects_allowed` to `false`, and fill `blocker_reason` whenever the scaffold is still the primary artifact: no files were reviewed, requested capabilities are unnamed, user-specific adaptations are empty, any requested capability is missing a `capability_evidence` entry that names adapted files plus a focused verification path, any core scaffold file remains unmodified without a named reason in `scaffold_unmodified_files`, the generated `package.json` or equivalent manifest has not been reviewed before dependency installation, the package manager is not the repo-supported `npm` path, install/lifecycle side effects are unknown, eval goldens are missing, README or env docs do not reflect the requested agent, live/payment/write/social behavior is listed without matching dry-run receipts and explicit blockers, verification commands were not run, any `verification_results` entry is absent or failed, or the template would perform live money/social/write behavior without a dry-run receipt first. Do not claim the agent is implemented until the receipt is `ready`, `blocker_reason` is `null`, every requested capability has at least one reviewed/adapted file plus a matching `capability_evidence` verification entry, dependency installation is allowed only after the manifest and install side effects are reviewed, every live side effect is either blocked or backed by a dry-run receipt, and every verification result is recorded as passed; report the blocker and continue adapting the template before verification.
