import { z } from "zod";
import {
  EndpointRouteContractSchema,
  MemoryIdempotencyStore,
  MemoryRateLimitStore,
  checkIdempotency,
  checkRateLimit,
  commitIdempotency,
  verifyX402Receipt,
  type EndpointPaymentReceipt,
  type IdempotencyStore,
  type RateLimitStore,
} from "../../../src/index.js";

export const X402BriefRequestSchema = z.object({
  topic: z.string().min(3).max(120),
  audience: z.string().min(2).max(80).default("agent builders"),
  depth: z.enum(["quick", "standard", "deep"]).default("standard"),
});
export type X402BriefRequest = z.infer<typeof X402BriefRequestSchema>;

export const X402BriefResponseSchema = z.object({
  ok: z.literal(true),
  brief: z.object({
    title: z.string(),
    summary: z.string(),
    implementation_steps: z.array(z.string()).min(1),
    refusal_boundary: z.string(),
  }),
  receipts: z.object({
    payment_receipt_id: z.string(),
    idempotency_status: z.enum(["execute", "replay", "commit"]),
    rate_limit_remaining: z.number().int().min(0),
    trace_id: z.string(),
  }),
});
export type X402BriefResponse = z.infer<typeof X402BriefResponseSchema>;

export const X402_GATED_AGENT_ROUTE = EndpointRouteContractSchema.parse({
  path: "/api/paid-brief",
  method: "POST",
  auth: "x402",
  description: "Payment-gated agent brief endpoint with x402, rate-limit, and idempotency boundaries.",
  input_schema: {
    type: "object",
    properties: {
      topic: { type: "string" },
      audience: { type: "string" },
      depth: { type: "string", enum: ["quick", "standard", "deep"] },
    },
    required: ["topic"],
  },
  output_schema: {
    type: "object",
    properties: {
      ok: { type: "boolean" },
      brief: { type: "object" },
      receipts: { type: "object" },
    },
    required: ["ok", "brief", "receipts"],
  },
  side_effects: ["runs paid brief generator after payment and replay guards pass"],
  emits_observability: ["latency", "error", "receipt"],
  replay: {
    deterministic: true,
    receipt_required: true,
    notes: "Idempotency records replay completed paid responses for matching request fingerprints.",
  },
  payment: {
    price_usd: "$0.010000",
    network: "base-sepolia",
    pay_to_env: "PAY_TO_ADDRESS",
  },
});

export interface HandleX402GatedBriefInput {
  readonly body: unknown;
  readonly headers: Headers | Record<string, string | string[] | undefined>;
  readonly paymentReceipt?: unknown;
  readonly expectedPayTo?: string;
  readonly stores?: {
    readonly idempotency?: IdempotencyStore<X402BriefResponse>;
    readonly rateLimit?: RateLimitStore;
  };
  readonly now?: Date;
  readonly traceId?: string;
}

export type X402GatedBriefResult =
  | { readonly ok: true; readonly status: number; readonly response: X402BriefResponse; readonly headers: Record<string, string> }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string; readonly headers?: Record<string, string> };

function headerValue(headers: HandleX402GatedBriefInput["headers"], name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    return Array.isArray(value) ? value[0] : value;
  }
  return undefined;
}

function deterministicBrief(input: X402BriefRequest): X402BriefResponse["brief"] {
  const depthSteps: Record<X402BriefRequest["depth"], string[]> = {
    quick: ["Validate the request and payment before work.", "Return one concise action and one receipt."],
    standard: [
      "Validate input against a schema before any paid work.",
      "Verify x402 amount, network, and pay-to configuration.",
      "Reserve idempotency, rate-limit the payer, then execute the agent task.",
      "Return safe receipts without raw payment headers.",
    ],
    deep: [
      "Validate request shape and reject malformed tasks before payment state is trusted.",
      "Verify x402 settlement metadata against the route contract and environment pay-to address.",
      "Reserve an idempotency key tied to the stable request fingerprint.",
      "Rate-limit by payer or verified principal, not by anonymous IP when payment identity exists.",
      "Execute deterministic business logic only after all boundaries pass.",
      "Commit the idempotency response and emit replayable receipt identifiers.",
    ],
  };

  return {
    title: `Paid brief: ${input.topic}`,
    summary: `For ${input.audience}, treat ${input.topic} as a paid endpoint boundary: payment is necessary but not sufficient; schema, replay, rate, and receipt checks still gate execution.`,
    implementation_steps: depthSteps[input.depth],
    refusal_boundary: "Do not execute paid business logic when payment, idempotency, or rate-limit verification fails.",
  };
}

export function handleX402GatedBrief(input: HandleX402GatedBriefInput): X402GatedBriefResult {
  const now = input.now ?? new Date();
  const traceId = input.traceId ?? `trace-${now.toISOString()}`;
  const parsedBody = X402BriefRequestSchema.safeParse(input.body);
  if (!parsedBody.success) {
    return { ok: false, status: 400, code: "invalid-input", message: "Request body does not match the paid brief schema" };
  }

  const payment = verifyX402Receipt({
    route: X402_GATED_AGENT_ROUTE,
    receipt: input.paymentReceipt,
    ...(input.expectedPayTo !== undefined ? { expectedPayTo: input.expectedPayTo } : {}),
    now,
    traceId,
  });
  if (!payment.ok) {
    return { ok: false, status: 402, code: payment.code, message: payment.message };
  }

  const idempotencyStore = input.stores?.idempotency ?? new MemoryIdempotencyStore<X402BriefResponse>();
  const idempotency = checkIdempotency<X402BriefResponse>({
    headers: input.headers,
    method: "POST",
    route: X402_GATED_AGENT_ROUTE.path,
    body: parsedBody.data,
    store: idempotencyStore,
    now,
    ttlMs: 86_400_000,
    traceId,
  });
  if (!idempotency.ok) {
    return { ok: false, status: idempotency.status, code: idempotency.code, message: idempotency.message };
  }
  if (idempotency.action === "replay") {
    return { ok: true, status: idempotency.statusCode ?? 200, response: idempotency.response, headers: { "X-Idempotency-Action": "replay" } };
  }

  const rateLimit = checkRateLimit({
    store: input.stores?.rateLimit ?? new MemoryRateLimitStore(),
    route: X402_GATED_AGENT_ROUTE.path,
    ...(payment.payment.payer !== undefined ? { subjectId: payment.payment.payer } : {}),
    requireSubject: true,
    limit: 3,
    windowMs: 60_000,
    now,
    traceId,
  });
  if (!rateLimit.ok) {
    return {
      ok: false,
      status: rateLimit.status,
      code: rateLimit.code,
      message: rateLimit.message,
      ...(rateLimit.headers !== undefined ? { headers: rateLimit.headers } : {}),
    };
  }

  const response = X402BriefResponseSchema.parse({
    ok: true,
    brief: deterministicBrief(parsedBody.data),
    receipts: {
      payment_receipt_id: payment.receipt.receipt_id,
      idempotency_status: idempotency.action,
      rate_limit_remaining: rateLimit.receipt.remaining,
      trace_id: traceId,
    },
  });

  const key = headerValue(input.headers, "idempotency-key");
  if (key === undefined) {
    return { ok: false, status: 500, code: "missing-idempotency-key-after-reserve", message: "Reserved request lost its idempotency key" };
  }
  const committed = commitIdempotency<X402BriefResponse>({
    store: idempotencyStore,
    key,
    route: X402_GATED_AGENT_ROUTE.path,
    method: "POST",
    body: parsedBody.data,
    response,
    statusCode: 200,
    now,
    ttlMs: 86_400_000,
    traceId,
  });
  if (!committed.ok) {
    return { ok: false, status: committed.status, code: committed.code, message: committed.message };
  }

  return { ok: true, status: 200, response, headers: { ...rateLimit.headers, "X-Idempotency-Action": "execute" } };
}

export function exampleReceipt(overrides: Partial<EndpointPaymentReceipt> = {}): EndpointPaymentReceipt {
  return {
    provider: "x402",
    network: "base-sepolia",
    amount_usd: "0.010000",
    payer: "0x2222222222222222222222222222222222222222",
    pay_to: "0x1111111111111111111111111111111111111111",
    receipt_id: "x402-gated-agent-example",
    settled_at: "2026-09-09T14:00:00.000Z",
    ...overrides,
  };
}
