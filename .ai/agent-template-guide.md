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
  "files_reviewed": ["soul.md", "src/contracts.ts", "src/endpoint.ts", "src/agent.test.ts"],
  "user_request_adaptations": ["added cited research output schema", "added unsupported-claim refusal golden"],
  "unchanged_scaffold_risk": "blocked until at least soul.md, contracts, tests, eval goldens, and README reflect the user's request",
  "verification_commands": ["npm run typecheck", "npm run test", "npm run eval"],
  "blocker_reason": null,
  "blockers": []
}
```

Set `template_ready_status` to `"blocked"`, `implementation_claim_allowed` to `false`, and fill `blocker_reason` whenever the scaffold is still the primary artifact: no files were reviewed, user-specific adaptations are empty, eval goldens are missing, verification commands were not run, or any verification command failed. Do not claim the agent is implemented until the receipt is `ready` and `blocker_reason` is `null`; report the blocker and continue adapting the template before verification.
