# tools/endpoint-tool

Wraps a deployed HTTP endpoint as a callable typed tool — the **SuperComponent pattern** for SoulForge.

A SoulForge endpoint may chain multiple tools internally (retrieval, scoring, memory, economic actions). `endpoint-tool` lets another agent treat that full pipeline as a single typed tool call: one input schema, one output schema, one observability event.

Informed by Haystack's SuperComponent research (`research/2026-05-28-haystack.md`):
> "a soulforge endpoint can be declared as a tool another agent calls. The outer agent sees one typed input/output contract; the inner endpoint's complexity is hidden."

This is distinct from `workflow-orchestrator` (which coordinates specialists via dispatch) — it is a *composability* primitive, not a coordination primitive.

## No API keys. No external dependencies.

Uses `globalThis.fetch` (Node ≥ 18) and `zod` for schema validation. Accepts an optional `fetchImpl` override for testing without a live server.

## Contract

| Operation | Inputs | Outputs | Side effects | Replay guarantee |
| --- | --- | --- | --- | --- |
| `buildEndpointTool(def)` | `EndpointToolDef` | `CallableEndpointTool` | None | Deterministic given same server response |
| `tool.plan(input)` | Typed input (validated by `inputSchema`) | Redacted `EndpointToolCallPlan` with URL, header names, stable hashes, and issues | None | Stable preflight receipt for approvals/evals |
| `tool.call(input)` | Typed input (validated by `inputSchema`) | `EndpointToolResult` (ok or error) | HTTP request, obs event returned in result | None (stateless caller) |

## API

```ts
import { buildEndpointTool } from "./tools/endpoint-tool/src/index.js";
import type {
  EndpointToolDef,
  EndpointToolResult,
  CallableEndpointTool,
} from "./tools/endpoint-tool/src/index.js";
import { z } from "zod";

const summarizer = buildEndpointTool({
  name: "summarizer",
  description: "Summarize a block of text",
  url: "https://my-agent.vercel.app/api/summarize",
  inputSchema: z.object({ text: z.string(), max_words: z.number().optional() }),
  outputSchema: z.object({ summary: z.string(), word_count: z.number() }),
  headers: { "x-api-key": process.env.MY_KEY ?? "" },
  timeoutMs: 15_000,
});

const plan = summarizer.plan({ text: "The quick brown fox..." });
console.log(plan.ok, plan.body_sha256);       // dry-run: no HTTP request, no secret header values

const result = await summarizer.call({ text: "The quick brown fox..." });

if (result.ok) {
  console.log(result.output.summary);         // typed z.output<TOut>
  console.log(result.latency_ms);             // ms
  console.log(result.obs);                    // EndpointToolObsEvent
} else {
  console.error(result.error_type, result.error);
}
```

## Request planning

Use `tool.plan(input)` before approval gates, eval replay, or irreversible outer workflows. Planning validates the input and endpoint URL, expands GET query parameters, and returns only safe request metadata: header names plus SHA-256 hashes of the input/body. Header values and request body contents are intentionally omitted.

```ts
const plan = summarizer.plan({ text: "Private payload" });
console.log(plan.ok);           // true when validation passed
console.log(plan.header_names); // ["Accept", "Content-Type", "x-api-key"]
console.log(plan.body_sha256);  // stable hash for replay, not the body
```

Failure behavior: invalid input and non-HTTP(S) URLs are returned as `issues`; no fetch occurs during planning.

## Error types

| `error_type` | Cause |
| --- | --- |
| `validation_input` | Input fails `inputSchema` — request never sent |
| `validation_output` | Response body fails `outputSchema` |
| `network` | `fetch` threw (DNS failure, connection refused, etc.) |
| `timeout` | Request exceeded `timeoutMs` |
| `http_error` | Server returned non-2xx status |
| `parse` | Response body was not valid JSON |

## Observability

Every call returns an `EndpointToolObsEvent` in `result.obs`:

```json
{
  "tool_name": "summarizer",
  "url": "https://my-agent.vercel.app/api/summarize",
  "method": "POST",
  "latency_ms": 312,
  "status_code": 200,
  "ok": true,
  "error_type": null,
  "timestamp": "2026-06-11T02:00:00.000Z"
}
```

Pipe this to `observability/` or your own JSONL sink for latency tracking and error rate monitoring.

## Testing without a live server

Pass `fetchImpl` to inject a mock:

```ts
const mockFetch: typeof fetch = async (_url, _init) => {
  return new Response(JSON.stringify({ summary: "mocked", word_count: 1 }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};

const tool = buildEndpointTool({
  ...def,
  fetchImpl: mockFetch,
});
```

## Run the example

```bash
tsx tools/endpoint-tool/examples/basic.ts
```

Spins up a local mock HTTP server, calls it via `buildEndpointTool`, and demonstrates: successful call, input validation failure, HTTP 500 error, timeout, and the obs event shape.

## Composition pattern

Use alongside `workflow-runner` to wire endpoints as steps in a deterministic pipeline:

```ts
import { buildEndpointTool } from "./tools/endpoint-tool/src/index.js";
import { runWorkflow } from "./tools/workflow-runner/src/index.js";

const fetchTool = buildEndpointTool({ name: "fetch", url: "...", ... });
const summarizeTool = buildEndpointTool({ name: "summarize", url: "...", ... });

await runWorkflow({
  pipelineId: "fetch-summarize",
  steps: [
    {
      name: "fetch",
      run: async (handoff) => {
        const r = await fetchTool.call({ url: handoff.target_url });
        if (!r.ok) throw new Error(r.error);
        return { raw_text: r.output.text };
      },
    },
    {
      name: "summarize",
      run: async (handoff) => {
        const r = await summarizeTool.call({ text: handoff.raw_text });
        if (!r.ok) throw new Error(r.error);
        return { summary: r.output.summary };
      },
    },
  ],
});
```
