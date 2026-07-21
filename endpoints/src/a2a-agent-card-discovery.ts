import type { A2AAgentCard, AgentCardFromManifestOptions } from "./a2a.js";
import { agentCardFromManifest } from "./a2a.js";
import { EndpointManifestContractSchema } from "./contracts.js";

export type HeaderLike = Headers | Record<string, string | undefined>;

export type A2AAgentCardDiscoveryErrorCode = "invalid-manifest" | "missing-base-url" | "invalid-base-url";

export interface A2AAgentCardDiscoveryReceipt {
  ok: boolean;
  endpoint: "/.well-known/agent.json";
  code?: A2AAgentCardDiscoveryErrorCode;
  agent_id?: string;
  agent_name?: string;
  base_url?: string;
  route_count?: number;
  skill_count?: number;
  discovered_at: string;
  trace_id?: string;
}

export interface HandleA2AAgentCardDiscoveryInput {
  /** Existing soulforge endpoint manifest. Validated before any card is emitted. */
  manifest: unknown;
  /** Explicit deployed base URL. Preferred over forwarded headers. */
  baseUrl?: string;
  /** Request headers used to derive base URL when `baseUrl` is omitted. */
  headers?: HeaderLike;
  /** Override the A2A agent id. Defaults to manifest.name. */
  agentId?: string;
  /** Whether this endpoint supports A2A streaming. */
  streaming?: boolean;
  /** Tags appended to every skill derived from the manifest routes. */
  extraTags?: readonly string[];
  /** Optional trace id copied into the discovery receipt. */
  traceId?: string;
  /** Deterministic clock for tests. */
  now?: Date;
  /** Cache lifetime for the discovery document. Defaults to 300 seconds. */
  cacheSeconds?: number;
}

export type A2AAgentCardDiscoveryResult =
  | {
      ok: true;
      status: 200;
      body: A2AAgentCard;
      headers: Record<string, string>;
      receipt: A2AAgentCardDiscoveryReceipt;
    }
  | {
      ok: false;
      status: 400;
      body: { ok: false; code: A2AAgentCardDiscoveryErrorCode; error: string };
      headers: Record<string, string>;
      receipt: A2AAgentCardDiscoveryReceipt;
    };

function getHeader(headers: HeaderLike | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  const lowerName = name.toLowerCase();
  const recordHeaders = headers as Record<string, string | undefined>;
  for (const [key, value] of Object.entries(recordHeaders)) {
    if (key.toLowerCase() === lowerName) return value;
  }
  return undefined;
}

function normalizeBaseUrl(baseUrl: string): string | undefined {
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    url.pathname = "";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return undefined;
  }
}

export function resolveA2AAgentCardBaseUrl(input: {
  baseUrl?: string;
  headers?: HeaderLike;
}): { ok: true; baseUrl: string } | { ok: false; code: "missing-base-url" | "invalid-base-url"; message: string } {
  if (input.baseUrl !== undefined) {
    const normalized = normalizeBaseUrl(input.baseUrl);
    if (normalized === undefined) {
      return { ok: false, code: "invalid-base-url", message: "A2A Agent Card discovery requires an http(s) base URL" };
    }
    return { ok: true, baseUrl: normalized };
  }

  const forwardedHost = getHeader(input.headers, "x-forwarded-host");
  const host = forwardedHost ?? getHeader(input.headers, "host");
  if (!host) {
    return {
      ok: false,
      code: "missing-base-url",
      message: "A2A Agent Card discovery requires baseUrl or forwarded host headers",
    };
  }

  const proto = getHeader(input.headers, "x-forwarded-proto") ?? "https";
  const firstHost = host.split(",")[0]?.trim();
  const firstProto = proto.split(",")[0]?.trim();
  if (!firstHost || !firstProto) {
    return {
      ok: false,
      code: "missing-base-url",
      message: "A2A Agent Card discovery could not derive a base URL from forwarded headers",
    };
  }

  const normalized = normalizeBaseUrl(`${firstProto}://${firstHost}`);
  if (normalized === undefined) {
    return { ok: false, code: "invalid-base-url", message: "Forwarded headers did not form an http(s) base URL" };
  }
  return { ok: true, baseUrl: normalized };
}

function discoveryHeaders(cacheSeconds: number): Record<string, string> {
  return {
    "content-type": "application/json; charset=utf-8",
    "cache-control": `public, max-age=${String(cacheSeconds)}`,
  };
}

function failureResult(input: {
  code: A2AAgentCardDiscoveryErrorCode;
  error: string;
  discoveredAt: string;
  traceId?: string;
  cacheSeconds: number;
}): A2AAgentCardDiscoveryResult {
  const receipt: A2AAgentCardDiscoveryReceipt = {
    ok: false,
    endpoint: "/.well-known/agent.json",
    code: input.code,
    discovered_at: input.discoveredAt,
  };
  if (input.traceId !== undefined) receipt.trace_id = input.traceId;
  return {
    ok: false,
    status: 400,
    body: { ok: false, code: input.code, error: input.error },
    headers: discoveryHeaders(input.cacheSeconds),
    receipt,
  };
}

/**
 * HTTP-shaped boundary for serving `GET /.well-known/agent.json`.
 *
 * The boundary validates the existing soulforge manifest before converting it to
 * an A2A Agent Card, resolves the public base URL explicitly or from forwarded
 * headers, and returns an observability-safe discovery receipt. It performs no
 * tool calls and never exposes secrets.
 */
export function handleA2AAgentCardDiscovery(
  input: HandleA2AAgentCardDiscoveryInput
): A2AAgentCardDiscoveryResult {
  const discoveredAt = (input.now ?? new Date()).toISOString();
  const cacheSeconds = input.cacheSeconds ?? 300;
  const manifest = EndpointManifestContractSchema.safeParse(input.manifest);
  if (!manifest.success) {
    const failureInput: Parameters<typeof failureResult>[0] = {
      code: "invalid-manifest",
      error: "Endpoint manifest does not satisfy the SoulForge endpoint contract",
      discoveredAt,
      cacheSeconds,
    };
    if (input.traceId !== undefined) failureInput.traceId = input.traceId;
    return failureResult(failureInput);
  }

  const baseInput: Parameters<typeof resolveA2AAgentCardBaseUrl>[0] = {};
  if (input.baseUrl !== undefined) baseInput.baseUrl = input.baseUrl;
  if (input.headers !== undefined) baseInput.headers = input.headers;
  const base = resolveA2AAgentCardBaseUrl(baseInput);
  if (!base.ok) {
    const failureInput: Parameters<typeof failureResult>[0] = {
      code: base.code,
      error: base.message,
      discoveredAt,
      cacheSeconds,
    };
    if (input.traceId !== undefined) failureInput.traceId = input.traceId;
    return failureResult(failureInput);
  }

  const options: AgentCardFromManifestOptions = { baseUrl: base.baseUrl };
  if (input.agentId !== undefined) options.agentId = input.agentId;
  if (input.streaming !== undefined) options.streaming = input.streaming;
  if (input.extraTags !== undefined) options.extraTags = input.extraTags;

  const card = agentCardFromManifest(manifest.data, options);
  const receipt: A2AAgentCardDiscoveryReceipt = {
    ok: true,
    endpoint: "/.well-known/agent.json",
    agent_id: card.id,
    agent_name: card.name,
    base_url: base.baseUrl,
    route_count: manifest.data.routes.length,
    skill_count: card.skills.length,
    discovered_at: discoveredAt,
  };
  if (input.traceId !== undefined) receipt.trace_id = input.traceId;

  return {
    ok: true,
    status: 200,
    body: card,
    headers: discoveryHeaders(cacheSeconds),
    receipt,
  };
}
