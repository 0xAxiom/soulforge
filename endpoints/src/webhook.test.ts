import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signWebhookBody, verifyWebhookRequest } from "./webhook.js";

const secret = "whsec_test_secret";
const event = {
  id: "evt_123",
  type: "agent.task.completed",
  data: { task_id: "task-1", status: "completed" },
  created_at: "2026-06-28T10:00:00.000Z",
};
const rawBody = JSON.stringify(event);
const now = new Date("2026-06-28T10:00:30.000Z");
const timestamp = Math.floor(new Date("2026-06-28T10:00:00.000Z").getTime() / 1000);

describe("verifyWebhookRequest", () => {
  it("accepts a valid SoulForge timestamped HMAC signature and returns a receipt", () => {
    const result = verifyWebhookRequest({
      rawBody,
      headers: signWebhookBody(rawBody, secret, timestamp),
      secret,
      provider: "stripe-like-provider",
      now,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);

    expect(result.event).toEqual(event);
    expect(result.receipt).toMatchObject({
      provider: "stripe-like-provider",
      event_id: "evt_123",
      event_type: "agent.task.completed",
      timestamp,
      signature_algorithm: "sha256",
      replay_window_seconds: 300,
    });
    expect(result.receipt.payload_sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects stale timestamped signatures before parsing payloads", () => {
    const result = verifyWebhookRequest({
      rawBody,
      headers: signWebhookBody(rawBody, secret, timestamp),
      secret,
      now: new Date("2026-06-28T10:10:01.000Z"),
      toleranceSeconds: 300,
    });

    expect(result).toMatchObject({
      ok: false,
      code: "timestamp-outside-window",
    });
  });

  it("rejects body tampering with a constant-time signature mismatch", () => {
    const result = verifyWebhookRequest({
      rawBody: JSON.stringify({ ...event, type: "agent.task.failed" }),
      headers: signWebhookBody(rawBody, secret, timestamp),
      secret,
      now,
    });

    expect(result).toMatchObject({
      ok: false,
      code: "signature-mismatch",
    });
  });

  it("accepts GitHub-style x-hub-signature-256 senders", () => {
    const signature = createHmac("sha256", secret).update(rawBody).digest("hex");
    const result = verifyWebhookRequest({
      rawBody,
      headers: { "x-hub-signature-256": `sha256=${signature}` },
      secret,
      now,
    });

    expect(result.ok).toBe(true);
  });

  it("fails closed for missing secrets or malformed event envelopes", () => {
    expect(
      verifyWebhookRequest({
        rawBody,
        headers: signWebhookBody(rawBody, secret, timestamp),
        secret: " ",
        now,
      })
    ).toMatchObject({ ok: false, code: "missing-secret" });

    const malformed = JSON.stringify({ id: "evt_123", data: {} });
    expect(
      verifyWebhookRequest({
        rawBody: malformed,
        headers: signWebhookBody(malformed, secret, timestamp),
        secret,
        now,
      })
    ).toMatchObject({ ok: false, code: "invalid-payload" });
  });
});
