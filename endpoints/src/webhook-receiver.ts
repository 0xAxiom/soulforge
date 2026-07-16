import type {
  VerifyWebhookRequestInput,
  WebhookEventEnvelope,
  WebhookVerificationErrorCode,
  WebhookVerificationReceipt,
} from "./webhook.js";
import { verifyWebhookRequest } from "./webhook.js";

export type WebhookEventHandlerResult = Record<string, unknown> | string | number | boolean | null | undefined;

export type WebhookEventHandler = (
  event: WebhookEventEnvelope,
  receipt: WebhookVerificationReceipt
) => WebhookEventHandlerResult | Promise<WebhookEventHandlerResult>;

export interface HandleWebhookReceiverInput
  extends Omit<VerifyWebhookRequestInput, "provider"> {
  /** Provider name written to the verification receipt. */
  provider: string;
  /** Event-type specific handlers. Keys match `event.type`. */
  handlers?: Record<string, WebhookEventHandler>;
  /** Optional catch-all handler when no event-type handler exists. */
  defaultHandler?: WebhookEventHandler;
}

export type WebhookReceiverResult =
  | {
      ok: true;
      status: 200 | 202;
      body: {
        ok: true;
        event_id: string;
        event_type: string;
        handled: boolean;
        result?: WebhookEventHandlerResult;
      };
      event: WebhookEventEnvelope;
      receipt: WebhookVerificationReceipt;
    }
  | {
      ok: false;
      status: 400 | 401 | 500;
      body: {
        ok: false;
        code: WebhookVerificationErrorCode | "handler-error";
        error: string;
      };
      receipt?: WebhookVerificationReceipt;
      event?: WebhookEventEnvelope;
    };

function statusForVerificationError(code: WebhookVerificationErrorCode): 400 | 401 {
  switch (code) {
    case "invalid-payload":
    case "invalid-timestamp":
    case "malformed-signature":
    case "unsupported-algorithm":
      return 400;
    case "missing-secret":
    case "missing-signature":
    case "signature-mismatch":
    case "timestamp-outside-window":
      return 401;
  }
}

/**
 * Verify a raw webhook request, dispatch it to an event handler, and return an
 * HTTP-shaped response object suitable for Next.js, Express, Workers, or tests.
 *
 * The raw body is verified before JSON parsing or handler execution. Handler
 * failures include the verification receipt so callers can emit observability
 * without logging payload secrets or signatures.
 */
export async function handleWebhookReceiver(
  input: HandleWebhookReceiverInput
): Promise<WebhookReceiverResult> {
  const verifyInput: VerifyWebhookRequestInput = {
    rawBody: input.rawBody,
    headers: input.headers,
    secret: input.secret,
    provider: input.provider,
  };
  if (input.toleranceSeconds !== undefined) verifyInput.toleranceSeconds = input.toleranceSeconds;
  if (input.now !== undefined) verifyInput.now = input.now;

  const verified = verifyWebhookRequest(verifyInput);

  if (!verified.ok) {
    return {
      ok: false,
      status: statusForVerificationError(verified.code),
      body: { ok: false, code: verified.code, error: verified.message },
    };
  }

  const handler = input.handlers?.[verified.event.type] ?? input.defaultHandler;
  if (!handler) {
    return {
      ok: true,
      status: 202,
      body: {
        ok: true,
        event_id: verified.event.id,
        event_type: verified.event.type,
        handled: false,
      },
      event: verified.event,
      receipt: verified.receipt,
    };
  }

  try {
    const result = await handler(verified.event, verified.receipt);
    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        event_id: verified.event.id,
        event_type: verified.event.type,
        handled: true,
        result,
      },
      event: verified.event,
      receipt: verified.receipt,
    };
  } catch (error: unknown) {
    return {
      ok: false,
      status: 500,
      body: {
        ok: false,
        code: "handler-error",
        error: error instanceof Error ? error.message : "Webhook handler failed",
      },
      event: verified.event,
      receipt: verified.receipt,
    };
  }
}
