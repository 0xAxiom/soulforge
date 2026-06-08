# social-channel-ingress

Minimal social channel message handler. Accepts a pre-assembled social context payload and returns a structured reply with optional reaction and user fact updates.

Canonical example for `souls/examples/social-channel-soul.md` and the **Provider pattern**: sender identity, history window, user facts, and platform constraints arrive pre-assembled — the agent never fetches them via tool calls during the turn.

Informed by `research/2026-05-26-elizaos.md`: "Social channel ingress has a different shape than HTTP."

## What it does

| Route | Auth | Purpose |
|---|---|---|
| `GET /api/manifest` | free | Capability declaration — soul, patterns, routes |
| `POST /api/message` | free | Handle one inbound social message |

## Social context shape

The request body is a `SocialContext` — richer than an HTTP body because it carries conversational state:

```json
{
  "platform": "telegram",
  "channel_id": "-1001234567890",
  "sender_id": "user_789",
  "sender_handle": "@melted",
  "message_id": "msg_456",
  "message_text": "can you check what the AXIOM burn total is?",
  "history_window": [
    { "role": "user", "sender": "@melted", "text": "gm", "ts": "2026-05-26T19:00:00Z" },
    { "role": "agent", "sender": "agent", "text": "gm — what's up?", "ts": "2026-05-26T19:00:05Z" }
  ],
  "user_facts": {
    "role": "founder",
    "projects": ["AppFactory", "AXIOM"],
    "timezone": "America/Los_Angeles"
  },
  "platform_constraints": {
    "max_length": 4096,
    "supports_markdown": true,
    "supports_reactions": true,
    "reply_threading": false
  }
}
```

## Reply shape

```json
{
  "reply_text": "AXIOM total burn since launch is ...",
  "reaction": null,
  "user_facts_updates": [],
  "in_reply_to": "msg_456",
  "trace_id": "550e8400-e29b-41d4-a716-446655440000"
}
```

`reply_text` is empty when the agent reacts instead of replying.
`user_facts_updates` carries any new facts to persist in the caller's memory layer.

## Run locally

```bash
npm install
cp .env.example .env.local
# edit .env.local and set ANTHROPIC_API_KEY
npm run dev
```

Discover the endpoint:

```bash
curl http://localhost:3000/api/manifest
```

Send a message:

```bash
curl -X POST http://localhost:3000/api/message \
  -H 'content-type: application/json' \
  -d '{
    "platform": "telegram",
    "channel_id": "-1001234567890",
    "sender_id": "user_789",
    "sender_handle": "@melted",
    "message_id": "msg_456",
    "message_text": "what is 2+2?",
    "history_window": [],
    "user_facts": null,
    "platform_constraints": {
      "max_length": 4096,
      "supports_markdown": true,
      "supports_reactions": true,
      "reply_threading": false
    }
  }'
```

## Deploy

```bash
vercel deploy --prod
```

Set `ANTHROPIC_API_KEY` in the Vercel project env.

## The Provider pattern

`user_facts` is pre-retrieved by the caller before the request is sent. The agent reads it from the context object — no tool call, no latency, no extra round-trip. This is the **Provider pattern** from ElizaOS: read-only context injection before the model call, distinct from tools (side-effectful, user-visible).

`history_window` is the caller's responsibility to bound. The endpoint never fetches history; it only processes what is given. If the agent needs earlier context, it should extract facts via `user_facts_updates` after each turn so callers can persist and re-inject them.

## Platform constraints enforcement

`parseModelOutput` in `src/reply.ts` applies constraints after the model call:
- Strips markdown if `supports_markdown` is false
- Truncates to `max_length` characters
- Nulls out `reaction` if `supports_reactions` is false
