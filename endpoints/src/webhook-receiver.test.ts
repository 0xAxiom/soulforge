import { describe, expect, it } from "vitest";
import { handleWebhookReceiver } from "./webhook-receiver.js";
import { signWebhookBody } from "./webhook.js";

const secret = "whsec_receiver_test";
const now = new Date("2026-07-10T14:00:30.000Z");
const timestamp = Math.floor(new Date("2026-07-10T14:00:00.000Z").getTime() / 1000);
const event = {
  id: "evt_receiver_1",
  type: "agent.task.completed",
  data: { task_id: "task-1", output: "done" },
  created_at: "2026-07-10T14:00:00.000Z",
};
const rawBody = JSON.stringify(event);

describe("handleWebhookReceiver", () => {
  it("verifies the raw body before dispatching an event handler", async () => {
    const seen: string[] = [];
    const result = await handleWebhookReceiver({
      rawBody,
      headers: signWebhookBody(rawBody, secret, timestamp),
      secret,
      provider: "agent-callback",
      now,
      handlers: {
        "agent.task.completed": (verifiedEvent, receipt) => {
          seen.push(`${verifiedEvent.id}:${receipt.event_type}`);
          return { queued: true, task_id: "task-1" };
        },
      },
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      ok: true,
      event_id: "evt_receiver_1",
      event_type: "agent.task.completed",
      handled: true,
      result: { queued: true, task_id: "task-1" },
    });
    expect(seen).toEqual(["evt_receiver_1:agent.task.completed"]);
  });

  it("rejects tampered bodies without running handlers", async () => {
    let ran = false;
    const result = await handleWebhookReceiver({
      rawBody: JSON.stringify({ ...event, type: "agent.task.failed" }),
      headers: signWebhookBody(rawBody, secret, timestamp),
      secret,
      provider: "agent-callback",
      now,
      handlers: {
        "agent.task.failed": () => {
          ran = true;
          return { queued: true };
        },
      },
    });

    expect(result).toMatchObject({
      ok: false,
      status: 401,
      body: { ok: false, code: "signature-mismatch" },
    });
    expect(ran).toBe(false);
  });

  it("accepts unknown event types without side effects when no default handler exists", async () => {
    const result = await handleWebhookReceiver({
      rawBody,
      headers: signWebhookBody(rawBody, secret, timestamp),
      secret,
      provider: "agent-callback",
      now,
      handlers: {},
    });

    expect(result).toMatchObject({
      ok: true,
      status: 202,
      body: { ok: true, handled: false, event_id: "evt_receiver_1" },
    });
  });

  it("returns handler errors with the verified receipt for observability", async () => {
    const result = await handleWebhookReceiver({
      rawBody,
      headers: signWebhookBody(rawBody, secret, timestamp),
      secret,
      provider: "agent-callback",
      now,
      handlers: {
        "agent.task.completed": () => {
          throw new Error("queue unavailable");
        },
      },
    });

    expect(result).toMatchObject({
      ok: false,
      status: 500,
      body: { ok: false, code: "handler-error", error: "queue unavailable" },
      receipt: { event_id: "evt_receiver_1", event_type: "agent.task.completed" },
    });
  });
});
