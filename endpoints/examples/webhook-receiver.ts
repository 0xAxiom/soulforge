import { handleWebhookReceiver, signWebhookBody } from "../src/index.js";
import type { WebhookEventEnvelope } from "../src/index.js";

const secret = "whsec_demo_receiver";
const now = new Date("2026-07-10T14:00:30.000Z");
const createdAt = new Date("2026-07-10T14:00:00.000Z");
const rawBody = JSON.stringify({
  id: "evt_demo_receiver_1",
  type: "agent.task.completed",
  data: { task_id: "task-demo-1", status: "completed" },
  created_at: createdAt.toISOString(),
});

const result = await handleWebhookReceiver({
  rawBody,
  headers: signWebhookBody(rawBody, secret, Math.floor(createdAt.getTime() / 1000)),
  secret,
  provider: "demo-agent-callback",
  now,
  handlers: {
    "agent.task.completed": (event: WebhookEventEnvelope) => ({
      action: "queued-followup",
      task_id: (event.data as { task_id: string }).task_id,
    }),
  },
});

console.log(JSON.stringify(result.body, null, 2));
if (!result.ok) throw new Error(result.body.error);
