# Webhook Receiver Template

**Category**: Signed callback endpoint
**Primary use**: AI coding agents creating webhook routes that must verify a raw body before side effects

## Contract

A webhook receiver is an auth boundary, not business logic. It must:

1. Read the raw request body exactly as delivered.
2. Verify `x-soulforge-signature` or `x-hub-signature-256` with `verifyWebhookRequest()`.
3. Reject stale timestamps before JSON parsing or handler execution.
4. Dispatch only verified `WebhookEventEnvelope` objects to event handlers.
5. Return an observability-safe receipt for success and handler failures.

## Minimal handler

```ts
import { handleWebhookReceiver } from "../../src/index.js";

export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  const result = await handleWebhookReceiver({
    rawBody,
    headers: request.headers,
    secret: process.env.WEBHOOK_SECRET ?? "",
    provider: "upstream-agent",
    handlers: {
      "agent.task.completed": async (event, receipt) => {
        // Queue durable work here. Do not log plaintext signatures or secrets.
        await persistReceipt(receipt);
        return { queued: true, event_id: event.id };
      },
    },
  });

  return Response.json(result.body, { status: result.status });
}
```

## Failure behavior

- Missing/invalid signatures return `401` and no handler runs.
- Malformed JSON or bad event envelopes return `400`.
- Unknown event types return `202` with `handled: false` unless a `defaultHandler` is provided.
- Handler exceptions return `500` with the verified receipt attached to the local result for telemetry.

## Verify locally

```bash
npm run test -- endpoints/src/webhook-receiver.test.ts
npx tsx endpoints/examples/webhook-receiver.ts
```
