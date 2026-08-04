# tools/provider-context

Deterministic read-only context injection for agents. A Provider runs before a model call and returns current-turn context such as time, channel, relationship data, feature flags, market prices, or platform constraints.

Providers are deliberately not tools: they expose no user-facing capability and should not perform side effects. They are also not memory: the value is computed for this turn and is not persisted unless a caller chooses to store the resolved artifact.

This implements the Provider primitive from `research/2026-05-26-elizaos.md`.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `buildProviderContext` | provider list, request object, optional memory object, optional timestamp | `ProviderContextResult` with typed context, issues, and a prompt block | None | Deterministic when providers and `now` are deterministic |
| `compileInstructionContext` | stable instruction blocks plus provider options | cache-friendly full prompt split into `staticPrompt` and `dynamicPrompt`, plus provider receipt | None | Static blocks sort by name; dynamic block replays from provider artifact |

`compileInstructionContext` implements the PydanticAI-style split from `research/2026-05-20-pydantic-ai.md`: stable soul identity/policy is rendered first for prompt-cache friendliness, while current-turn Provider values are appended as dynamic instructions that callers should not persist into history.

## API

```ts
import {
  buildProviderContext,
  compileInstructionContext,
  currentTimeProvider,
  requestFieldProvider,
  type ContextProvider,
} from "./tools/provider-context/src/index.js";

const flags: ContextProvider<Record<string, unknown>> = {
  name: "feature_flags",
  description: "Runtime feature gates for this turn",
  ttlMs: 30_000,
  resolve: ({ request }) => ({
    channel: request["platform"] ?? "unknown",
    allow_live_actions: false,
  }),
};

const providerOnly = await buildProviderContext({
  request: { platform: "telegram", relationship: "operator" },
  providers: [currentTimeProvider(), requestFieldProvider("relationship", "relationship"), flags],
});

const compiled = await compileInstructionContext({
  request: { platform: "telegram", relationship: "operator" },
  staticInstructions: [
    { name: "identity", content: "You are a Base-native research agent." },
    { name: "voice", content: "Be direct and receipt-oriented." },
  ],
  providers: [currentTimeProvider(), requestFieldProvider("relationship", "relationship"), flags],
});

if (providerOnly.ok) {
  callModel({ system: compiled.prompt, ...turn });
}
```

## Failure behavior

`buildProviderContext` resolves every provider it can and records structured issues for missing requirements, bad provider names, thrown resolver errors, and non-serializable values. By default it fails closed (`ok: false`) when any issue exists, but still returns successfully resolved context for debugging. Set `failClosed: false` when a caller treats providers as best-effort hints.

Provider names must be stable `snake_case` so prompt blocks, traces, and tests can refer to them deterministically.

## Demo

```sh
npx tsx tools/provider-context/examples/demo.ts
```

## Relationship to other primitives

- **`endpoints/`** can resolve Provider context at the request boundary before a model call.
- **`memory/`** can supply read-only facts into providers, but provider-context does not persist by itself.
- **`observability/`** should receive the returned `issues` if a production endpoint wants provider failures in traces.
- **`tools/`** remain side-effecting capabilities; Providers only describe the current turn.
