# tools/provider-context

Deterministic read-only context injection for agents. A Provider runs before a model call and returns current-turn context such as time, channel, relationship data, feature flags, market prices, or platform constraints.

Providers are deliberately not tools: they expose no user-facing capability and should not perform side effects. They are also not memory: the value is computed for this turn and is not persisted unless a caller chooses to store the resolved artifact.

This implements the Provider primitive from `research/2026-05-26-elizaos.md`.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `buildProviderContext` | provider list, request object, optional memory object, optional timestamp | `ProviderContextResult` with typed context, issues, and a prompt block | None | Deterministic when providers and `now` are deterministic |

## API

```ts
import {
  buildProviderContext,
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

const result = await buildProviderContext({
  request: { platform: "telegram", relationship: "operator" },
  providers: [
    currentTimeProvider(),
    requestFieldProvider("relationship", "relationship"),
    flags,
  ],
});

if (result.ok) {
  callModel({ system: result.prompt, ...turn });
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
