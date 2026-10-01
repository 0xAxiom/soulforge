# endpoints/

Endpoint primitives define how humans, agents, services, and paid callers reach an agent. Endpoints are explicit boundaries: validate input, verify auth or payment, call typed tools, persist receipts, emit observability, and return structured output.

## Contract

| Concern | Required behavior |
| --- | --- |
| Inputs | Validate before tool execution. |
| Outputs | Return structured JSON or a typed local response. |
| Auth/payment | Verify before side effects. |
| Side effects | Declare and isolate tool calls, upstream fetches, posts, or financial actions. |
| Observability | Emit latency and errors; emit receipt events for paid routes. |
| Replay | Persist request metadata, receipts, and deterministic fixtures where possible. |
| Failure | Return useful errors without executing downstream work. |

## Modules

| Module | Path | Purpose |
| --- | --- | --- |
| Contracts | `src/contracts.ts` | Zod schemas for endpoint manifests, routes, traces, invocations, and x402 receipts. |
| A2A contracts | `src/a2a.ts` | A2A protocol types (AgentCard, Task, Part, Artifact, JSON-RPC) + `agentCardFromManifest()` builder. |
| A2A Agent Card discovery boundary | `src/a2a-agent-card-discovery.ts` | HTTP-shaped `GET /.well-known/agent.json` helper that validates manifests, resolves public base URLs, and emits discovery receipts. |
| A2A handler boundary | `src/a2a-handler.ts` | Validates JSON-RPC `message/send`, runs a typed task handler, and returns JSON-RPC responses with observability-ready receipts. |
| Webhook verifier | `src/webhook.ts` | HMAC signature verification, replay-window checks, typed event envelopes, and verification receipts for webhook endpoints. |
| Webhook receiver boundary | `src/webhook-receiver.ts` | HTTP-shaped signed webhook dispatcher that verifies raw bodies before handler side effects. |
| API-key verifier | `src/api-key.ts` | Fail-closed bearer/custom-header API-key verification with hashed credentials and observability-safe receipts. |
| x402 receipt verifier | `src/x402-receipt.ts` | Fail-closed paid-route receipt boundary that checks amount, network, and configured pay-to before business logic. |
| Idempotency boundary | `src/idempotency.ts` | Reserves first execution, rejects in-flight/conflicting duplicates, and replays committed responses for side-effecting endpoint routes. |
| Rate-limit boundary | `src/rate-limit.ts` | Fixed-window per-route/per-subject admission control with 429-shaped failures, `RateLimit-*` headers, and safe receipts. |
| Endpoint-as-tool adapter | `src/endpoint-tool.ts` | Wraps a validated endpoint route as a callable tool contract and typed invocation artifact without executing business logic. |
| Agentic loop boundary | `src/agentic-loop.ts` | Runs request → structured tool calls → tool execution → resume loops with max-iteration receipts and fail-closed validation. |
| Endpoint workflow shape planner | `src/workflow-shape.ts` | Maps ADK-style sequential, parallel, and loop workflows into SoulForge endpoint patterns with deterministic guardrail/risk reports. |
| Output validation retry boundary | `src/validation-retry.ts` | Retries provider/application handlers against declared Zod output schemas and emits hash-only validation receipts. |
| Endpoint startup readiness | `src/initialize.ts` | Fail-fast manifest, credential-env, and required-tool checks before an endpoint accepts traffic. |
| MCP HTTP auth boundary | `src/mcp-http-auth.ts` | Fails closed for HTTP-adapted MCP servers with loopback-only mode, bearer verification, `WWW-Authenticate`, and protected-resource metadata. |
| MCP roots resolver | `examples/soulforge-mcp-server/handlers/roots.ts` | Lists configured filesystem roots and rejects path-taking resource handlers that escape those roots. |
| MCP eval scorer discovery | `examples/soulforge-mcp-server/handlers/eval-scorer-index.ts` | Derives `soulforge://eval/scorers` metadata and per-scorer documentation bundles from `eval/score`. |
| MCP memory discovery | `examples/soulforge-mcp-server/handlers/memory-index.ts` | Derives `soulforge://memory/modules` metadata and per-module documentation bundles from `memory/`. |
| MCP endpoint discovery | `examples/soulforge-mcp-server/handlers/endpoint-index.ts` | Derives `soulforge://endpoints/primitives` metadata and endpoint documentation bundles from source boundaries, examples, and templates. |
| MCP research discovery | `examples/soulforge-mcp-server/handlers/research-index.ts` | Derives `soulforge://research/notes` metadata and per-note documentation bundles with extracted build learnings. |
| x402 template | `templates/x402-endpoint.md` | Next.js + `x402-next` reference template for per-call USDC payment. |
| API-key template | `templates/api-key-endpoint.md` | Bearer-token authenticated endpoint template; schema-first typed-function pattern. |
| A2A template | `templates/a2a-endpoint.md` | Agent-to-Agent (A2A) compatible endpoint: Agent Card discovery, JSON-RPC task endpoint, manifest alignment. |
| Webhook receiver template | `templates/webhook-receiver.md` | Signed callback endpoint pattern with raw-body verification, event dispatch, and safe receipts. |
| Idempotent endpoint template | `templates/idempotent-endpoint.md` | Side-effecting endpoint pattern with `Idempotency-Key` reservation, conflict rejection, and replayed committed responses. |
| URL inspector | `examples/url-inspector/` | Paid x402 endpoint example. |
| x402 gated agent | `examples/x402-gated-agent/` | Copyable paid-agent handler that composes x402 receipt verification, idempotency, payer rate limits, and replay-safe receipts. |
| URL inspector with memory | `examples/url-inspector-with-memory/` | Local memory-backed endpoint reference. |

## Endpoint Kinds

| Kind | Auth model | Required guardrail |
| --- | --- | --- |
| `free` | none | no sensitive side effects; rate limit anonymous/IP buckets when public |
| `x402` | per-call USDC payment | payment contract, receipt observability, no execution before payment; rate limit payer/principal |
| `api-key` | bearer token | key validation and caller rate limit before side effects |
| `webhook` | signed payload | signature verification before side effects |

## x402 Receipt Verification

Paid route handlers should not execute business logic just because receipt-shaped data exists. `verifyX402Receipt()` validates the route is `auth: "x402"`, parses the receipt with `EndpointPaymentReceiptSchema`, compares normalized amount, network, and configured `PAY_TO_ADDRESS`, then returns an observability-safe receipt.

```ts
import { verifyX402Receipt } from "./endpoints/src/index.js";

const payment = verifyX402Receipt({
  route,
  receipt: invocation.payment_receipt,
  expectedPayTo: process.env.PAY_TO_ADDRESS,
});

if (!payment.ok) return Response.json({ error: payment.code }, { status: 402 });
// payment.receipt is safe to persist before running paid work.
```

Verify locally:

```bash
npm run test -- endpoints/src/x402-receipt.test.ts
npx tsx endpoints/examples/x402-receipt-verifier.ts
```

## API-Key Boundary Verification

API-key routes should verify the presented key before any tool execution and should never log the plaintext key. `verifyApiKeyRequest()` supports Authorization bearer tokens by default, custom headers such as `x-api-key`, plaintext credentials for local demos, and SHA-256 credential hashes for production config. Successful verification returns a typed receipt safe for observability.

```ts
import { sha256ApiKey, verifyApiKeyRequest } from "./endpoints/src/index.js";

const result = verifyApiKeyRequest({
  headers: request.headers,
  credentials: [{
    keyId: "ops-key-1",
    principalId: "agent:ops-caller",
    sha256: sha256ApiKey(process.env.API_KEY ?? "")
  }]
});

if (!result.ok) return Response.json({ error: result.code }, { status: 401 });
// result.receipt is safe to persist; result.credential identifies the caller.
```

Verify locally:
```bash
npm run test -- endpoints/src/api-key.test.ts
npx tsx endpoints/examples/api-key-verifier.ts
```

## Idempotency Boundary

Side-effecting endpoints should reserve an `Idempotency-Key` before business logic runs, then commit the response after the side effect succeeds. `checkIdempotency()` fails closed for missing/malformed keys, in-flight duplicates, expired records, and key reuse with a different request fingerprint. Completed matching requests return `action: "replay"` with the stored response.

```ts
import { checkIdempotency, commitIdempotency, MemoryIdempotencyStore } from "./endpoints/src/index.js";

const store = new MemoryIdempotencyStore();
const idem = checkIdempotency({ headers: request.headers, method: "POST", route: "/api/run", body: input, store });
if (!idem.ok) return Response.json({ error: idem.code }, { status: idem.status });
if (idem.action === "replay") return Response.json(idem.response, { status: idem.statusCode ?? 200 });
// execute side effect once, then commit response for replay
```

Verify locally:
```bash
npm run test -- endpoints/src/idempotency.test.ts
npx tsx endpoints/examples/idempotency-boundary.ts
```

## Rate-Limit Boundary

Free, paid, and authenticated routes should enforce caller budgets before handler execution. `checkRateLimit()` reserves one request in a fixed `(route, subject)` window, returns `RateLimit-*`/`Retry-After` headers, and emits a safe receipt keyed by subject hash. Use a verified API-key principal, wallet, x402 payer, or auth principal as `subjectId`; anonymous routes can fall back to `ip`.

```ts
import { MemoryRateLimitStore, checkRateLimit } from "./endpoints/src/index.js";

const rateLimit = checkRateLimit({
  store: new MemoryRateLimitStore(),
  route: "/api/run",
  subjectId: apiKeyReceipt.principal_id,
  requireSubject: true,
  limit: 30,
  windowMs: 60_000,
});

if (!rateLimit.ok) return Response.json({ error: rateLimit.code }, { status: rateLimit.status, headers: rateLimit.headers });
// rateLimit.receipt is safe to persist before running the endpoint handler.
```

Verify locally:
```bash
npm run test -- endpoints/src/rate-limit.test.ts
npx tsx endpoints/examples/rate-limit-boundary.ts
```

## Endpoint-as-Tool Adapter

Use `endpointToolsFromManifest()` when a full endpoint should appear to another agent as one callable tool. The adapter derives stable tool names from manifest routes, preserves auth/payment/replay contracts, preflights required object inputs and simple JSON-schema property types, then emits a typed `EndpointInvocation` artifact. It does not execute route business logic; auth, payment, idempotency, rate limits, and handlers still run at the endpoint boundary.

```ts
import { createEndpointToolInvocation, endpointToolsFromManifest } from "./endpoints/src/index.js";

const [tool] = endpointToolsFromManifest(manifest);
const call = createEndpointToolInvocation({
  tool,
  input: { topic: "Base agents" },
  trace: { trace_id: "trace-1" },
});
```

Verify locally:
```bash
npm run test -- endpoints/src/endpoint-tool.test.ts
npx tsx endpoints/examples/endpoint-as-tool.ts
```

Failure behavior: invalid route/manifests fail through Zod parsing; invalid tool input returns structured issue codes before route invocation material is built.

## Agentic Loop Boundary

Some endpoints need the Mirascope-style `resume()` shape: request → model emits tool calls → endpoint executes tools → model resumes to structured output. `runAgenticEndpointLoop()` keeps that loop explicit without importing a framework runtime. It validates every handler response before tool execution, checks each tool result answers the planned call id/name, caps iterations, and returns a replayable receipt with request/output hashes.

```ts
import { runAgenticEndpointLoop } from "./endpoints/src/index.js";

const result = await runAgenticEndpointLoop(requestJson, agentHandler, executeTool, {
  traceId: "trace-123",
  maxIterations: 5,
});
if (!result.ok) return Response.json({ error: result.status }, { status: 500 });
```

Verify locally:
```bash
npm run test -- endpoints/src/agentic-loop.test.ts
npx tsx endpoints/examples/agentic-loop.ts
```

Failure behavior: malformed tool-call responses stop before execution, mismatched tool receipts fail as `tool_error`, and exhausted loops return `max_iterations` instead of spinning.

## Endpoint Workflow Shapes

Use `planEndpointWorkflow()` when translating a multi-agent or multi-tool design into an endpoint handler. It makes the ADK-inspired shape decision explicit before code exists:

| Shape | Endpoint pattern | Main guardrail |
| --- | --- | --- |
| `sequential` | Chained tool calls in one handler | Later steps may only read keys written by earlier steps. |
| `parallel` | Concurrent independent calls plus deterministic join | Sibling steps cannot read keys written by other siblings. |
| `loop` | Poll/resume handler with bounded attempts | `loopStop`, retry budget, and polling interval must be declared. |

```ts
import { planEndpointWorkflow } from "./endpoints/src/index.js";

const plan = planEndpointWorkflow({
  shape: "parallel",
  idempotencyKey: "run-123",
  retryBudget: 1,
  joinStrategy: "all",
  steps: [
    { id: "fetch-a", writes: ["a"] },
    { id: "fetch-b", writes: ["b"] }
  ]
});
if (!plan.ok) throw new Error(plan.risks[0]?.message);
```

Verify locally:
```bash
npm run test -- endpoints/src/workflow-shape.test.ts
npx tsx endpoints/examples/workflow-shape.ts
```

Failure behavior: missing idempotency/retry controls, hidden sequential dependencies, missing join strategies, and open-ended loops return named risk codes instead of letting a coding agent wire an unsafe endpoint shape.

## Output Validation Retry Boundary

When an endpoint handler calls a model or provider that may return schema-shaped-but-invalid output, wrap it with `runValidatedEndpointHandler()` before returning the response. The boundary retries with structured schema feedback, validates with the caller's Zod output schema, and emits a receipt containing hashes and issue counts instead of raw malformed payloads.

```ts
import { z } from "zod";
import { runValidatedEndpointHandler } from "./endpoints/src/index.js";

const OutputSchema = z.object({ answer: z.string(), citations: z.array(z.string()).min(1) });
const result = await runValidatedEndpointHandler(requestJson, aiHandler, {
  outputSchema: OutputSchema,
  maxAttempts: 2,
  traceId: "trace-validated-output"
});
if (!result.ok) return Response.json({ error: result.status, issues: result.issues }, { status: 502 });
return Response.json(result.output);
```

Verify locally:
```bash
npm run test -- endpoints/src/validation-retry.test.ts
npx tsx endpoints/examples/validation-retry.ts
```

Failure behavior: invalid retry budgets fail before handler execution, handler exceptions stop immediately, and exhausted validation retries return `max_attempts` without treating malformed output as endpoint truth.

## Endpoint Startup Readiness

Use `checkEndpointInitialization()` during process startup, before a server accepts requests. It parses the endpoint manifest, detects duplicate route contracts, verifies x402 pay-to envs, verifies API-key/webhook credential envs, and confirms caller-declared required tools are available. The result is a safe startup receipt for observability; failures are structured issues, not thrown surprises on the first live request.

```ts
import { checkEndpointInitialization } from "./endpoints/src/index.js";

const readiness = checkEndpointInitialization({
  manifest,
  env: process.env,
  requiredTools: [{ name: "wallet-profiler", available: Boolean(walletProfiler) }],
});
if (!readiness.ok) throw new Error(readiness.issues.map((issue) => issue.code).join(","));
```

Verify locally:
```bash
npm run test -- endpoints/src/initialize.test.ts
npx tsx endpoints/examples/startup-readiness.ts
```

Failure behavior: missing payment/auth/webhook credential envs, duplicate routes, unavailable tools, and malformed manifests all fail before route handlers can execute.

## MCP HTTP Auth Boundary

The reference MCP server is stdio-first. If you adapt it to HTTP, put `verifyMcpHttpAuth()` in front of every MCP resource and tool handler. Choose `loopback-only` for local bridges or `bearer` for remote callers. Bearer failures return `401` with a `WWW-Authenticate` challenge; loopback violations return `403`. `buildMcpProtectedResourceMetadata()` emits the protected-resource document clients can discover at `/.well-known/oauth-protected-resource`.

```ts
import { verifyMcpHttpAuth } from "./endpoints/src/index.js";

const auth = verifyMcpHttpAuth({
  mode: "bearer",
  headers: request.headers,
  credentials: [{ keyId: "mcp", principalId: "agent:client", sha256: process.env.MCP_KEY_SHA256 ?? "" }]
});

if (!auth.ok) {
  return Response.json({ error: auth.code }, { status: auth.status, headers: { "WWW-Authenticate": auth.wwwAuthenticate } });
}
// auth.receipt is safe to persist before dispatching the MCP handler.
```

OAuth is not built into the stdio reference server. If a remote HTTP adapter adds an OAuth proxy, validate the callback before minting any MCP bearer/API-key credential. `verifyMcpOAuthProxyCallback()` requires HTTPS, an exact registered redirect URI after removing only OAuth response fields, exact state, an authorization code, and no access, refresh, ID, or fragment tokens in the callback URL. Its receipt hashes state and records only `code_present`, never raw token or code material.

```ts
import { verifyMcpOAuthProxyCallback } from "./endpoints/src/index.js";

const callback = verifyMcpOAuthProxyCallback({
  callbackUrl: request.url,
  registeredRedirectUri: "https://mcp.example.com/oauth/callback",
  expectedState: session.expectedState,
});

if (!callback.ok) {
  return Response.json({ error: callback.code }, { status: callback.status });
}
// callback.receipt is safe to persist before exchanging the authorization code outside MCP handler context.
```

Verify locally:
```bash
npm run test -- endpoints/src/mcp-http-auth.test.ts
```

## Webhook Receiver Verification

Webhook routes must verify signatures against the raw request body before parsing JSON or executing tools. `verifyWebhookRequest()` supports SoulForge-style timestamped signatures (`x-soulforge-signature: t=<unix>,v1=<hmac>`) and GitHub-style `x-hub-signature-256` senders. Successful verification returns a typed `WebhookEventEnvelope` plus a receipt that can be written to observability.

For full callback routes, `handleWebhookReceiver()` wraps verification and event-type dispatch into an HTTP-shaped result. Unknown event types return `202` with `handled: false`; invalid signatures never run handlers; handler failures return `500` while keeping the verified receipt available for telemetry.

```ts
import { verifyWebhookRequest } from "./endpoints/src/index.js";

const result = verifyWebhookRequest({
  rawBody,
  headers: request.headers,
  secret: process.env.WEBHOOK_SECRET ?? "",
  provider: "upstream-agent"
});

if (!result.ok) return Response.json({ error: result.code }, { status: 401 });
// result.event is safe to route; result.receipt is safe to persist.
```

Verify locally:

```bash
npm run test -- endpoints/src/webhook.test.ts
npm run test -- endpoints/src/webhook-receiver.test.ts
npx tsx endpoints/examples/webhook-receiver.ts
```

## A2A Agent Card

Any soulforge endpoint can expose itself as an A2A-discoverable agent by generating an Agent Card from its existing manifest contract. Route code should use `handleA2AAgentCardDiscovery()` so the public card is only emitted after manifest validation and base URL resolution:

```ts
import { handleA2AAgentCardDiscovery } from "./endpoints/src/index.js";

const result = handleA2AAgentCardDiscovery({
  manifest,
  headers: request.headers,
});
// return Response.json(result.body, { status: result.status, headers: result.headers });
// result.receipt is safe to persist for discovery telemetry.
```

The helper serves `GET /.well-known/agent.json`, derives `baseUrl` from `x-forwarded-proto` + `x-forwarded-host` when not provided explicitly, fails closed without URL material, and reflects api-key/x402 route auth into the card.

The `parseA2ARequest`, `createA2ATask`, and `createFailedA2ATask` helpers handle the JSON-RPC `message/send` envelope so A2A task handlers stay focused on business logic. Completed and failed task helpers now emit replay-stable artifact/message ids by hashing task id, context id, and structured payload; pass an explicit `artifactId` or `messageId` only when a caller already owns the handoff identifier.

For HTTP endpoints, use `handleA2AJsonRpc()` as the fail-closed boundary around the task handler:

```ts
import { createA2ATask, handleA2AJsonRpc } from "./endpoints/src/index.js";

const result = await handleA2AJsonRpc(await request.json(), ({ params }) => {
  return createA2ATask(
    "task-1",
    params.message.contextId ?? "ctx-1",
    { answer: "structured result" },
    { artifactName: "answer", metadata: { schema: "answer.v1" } }
  );
});

// return Response.json(result.body, { status: result.status });
// result.receipt is ready for observability/error telemetry.
```

Verify locally:

```bash
npm run test -- endpoints/src/a2a-agent-card-discovery.test.ts
npm run test -- endpoints/src/a2a-handler.test.ts
npx tsx endpoints/examples/a2a-agent-card-discovery.ts
```

## Typed Contract Example

```ts
import { EndpointManifestContractSchema } from "./endpoints/src/index.js";

const manifest = EndpointManifestContractSchema.parse({
  name: "url-inspector",
  version: "0.1.0",
  description: "Paid URL metadata inspector.",
  routes: [
    {
      path: "/api/inspect",
      method: "POST",
      auth: "x402",
      description: "Inspect a URL after payment.",
      input_schema: { type: "object", properties: { url: { type: "string" } } },
      output_schema: { type: "object", properties: { title: { type: ["string", "null"] } } },
      side_effects: ["fetches upstream URL"],
      emits_observability: ["latency", "error", "receipt"],
      replay: {
        deterministic: false,
        receipt_required: true,
        notes: "Replay uses captured response fixtures and payment receipt metadata."
      },
      payment: {
        price_usd: "$0.01",
        network: "base",
        pay_to_env: "PAY_TO_ADDRESS"
      }
    }
  ],
  publisher: { name: "SoulForge" }
});
```

## Structural Convention

Endpoint examples use predictable names so AI coding agents can extend them reliably:

```text
<agent>/
├── README.md
├── .env.example
├── package.json
├── middleware.ts              payment/auth boundary when HTTP based
├── app/api/manifest/route.ts  free machine-readable discovery
├── app/api/<tool>/route.ts    paid/authenticated route
└── src/                       local tool/memory/eval code when not using Next routes
```

The manifest route is the agent's machine-readable business card. Any endpoint exposing paid or tool-backed behavior should have an equivalent manifest contract.

## AI Coding Agent Guidance

When a user asks for an endpoint:

1. Identify the auth/payment model.
2. Write or update the route contract first.
3. Validate request input before payment-independent work.
4. Verify payment/auth before tool execution.
5. Emit observability for success and failure.
6. Persist receipts for paid routes.
7. Add eval goldens for success and refusal/failure behavior.
8. Document env vars and local reproduction steps.

Do not create a route that calls tools before validation. Do not bury payment checks inside business logic. Do not return freeform JSON from tool-backed routes.

## Examples

| Directory | Demonstrates | Verify |
| --- | --- | --- |
| `examples/url-inspector/` | x402-paid metadata endpoint | `npm --prefix endpoints/examples/url-inspector run build` |
| `examples/url-inspector-with-memory/` | local endpoint logic with memory and reflection | `npm run test -- endpoints/examples/url-inspector-with-memory` |
| `examples/a2a-wallet-analyst/` | A2A agent card + JSON-RPC task endpoint + wallet profiler | `npm --prefix endpoints/examples/a2a-wallet-analyst run build` |
| `examples/soulforge-mcp-server/` | MCP stdio server for soul, memory, eval, observability, guardrail tools, economic-action boundary checks, and tool primitive discovery resources | `npm run test -- soulforge-mcp-server` |
| `examples/x402-receipt-verifier.ts` | Static paid-route receipt boundary demo that verifies route amount/network/payee before paid work | `npx tsx endpoints/examples/x402-receipt-verifier.ts` |
| `examples/validation-retry.ts` | Output-schema retry demo that repairs malformed provider output before endpoint response | `npx tsx endpoints/examples/validation-retry.ts` |
| `examples/webhook-receiver.ts` | Signed webhook verification + event dispatch boundary | `npx tsx endpoints/examples/webhook-receiver.ts` |

## Verify

```bash
npm run test -- endpoints
npm run typecheck
npm run lint
```
