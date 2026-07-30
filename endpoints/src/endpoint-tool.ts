import { z } from "zod";
import {
  EndpointInvocationSchema,
  EndpointManifestContractSchema,
  EndpointRouteContractSchema,
  createTraceContext,
  type EndpointInvocation,
  type EndpointManifestContract,
  type EndpointRouteContract,
  type EndpointTraceContext,
} from "./contracts.js";

const SAFE_TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;

export const EndpointToolContractSchema = z.object({
  name: z.string().regex(SAFE_TOOL_NAME),
  description: z.string().min(1),
  route: EndpointRouteContractSchema,
  input_schema: z.unknown(),
  output_schema: z.unknown(),
  auth: z.enum(["free", "x402", "api-key", "webhook"]),
  side_effects: z.array(z.string()),
  replay: z.object({
    deterministic: z.boolean(),
    receipt_required: z.boolean(),
    notes: z.string().min(1),
  }),
  manifest_name: z.string().min(1),
  manifest_version: z.string().min(1),
});

export type EndpointToolContract = z.infer<typeof EndpointToolContractSchema>;

export type EndpointToolInputIssueCode =
  | "input-not-object"
  | "missing-required-key"
  | "type-mismatch";

export interface EndpointToolInputIssue {
  readonly code: EndpointToolInputIssueCode;
  readonly path: string;
  readonly message: string;
}

export type EndpointToolInputValidationResult =
  | { readonly ok: true; readonly issues: readonly [] }
  | { readonly ok: false; readonly issues: readonly EndpointToolInputIssue[] };

export interface EndpointToolInvocationInput {
  readonly tool: EndpointToolContract;
  readonly input: unknown;
  readonly trace?: Partial<EndpointTraceContext>;
  readonly paymentReceipt?: unknown;
}

export type EndpointToolInvocationResult =
  | { readonly ok: true; readonly invocation: EndpointInvocation; readonly validation: EndpointToolInputValidationResult }
  | { readonly ok: false; readonly code: "invalid-tool-input" | "invalid-invocation"; readonly issues: readonly EndpointToolInputIssue[]; readonly message: string };

export function endpointToolName(manifestName: string, route: EndpointRouteContract): string {
  const raw = `${manifestName}_${route.method}_${route.path}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  const safe = raw.replace(/^[^a-z]+/, "");
  return safe.length > 0 ? safe : "endpoint_tool";
}

export function endpointToolFromRoute(
  manifest: EndpointManifestContract,
  route: EndpointRouteContract
): EndpointToolContract {
  const parsedManifest = EndpointManifestContractSchema.parse(manifest);
  const parsedRoute = EndpointRouteContractSchema.parse(route);
  return EndpointToolContractSchema.parse({
    name: endpointToolName(parsedManifest.name, parsedRoute),
    description: parsedRoute.description,
    route: parsedRoute,
    input_schema: parsedRoute.input_schema,
    output_schema: parsedRoute.output_schema,
    auth: parsedRoute.auth,
    side_effects: parsedRoute.side_effects,
    replay: parsedRoute.replay,
    manifest_name: parsedManifest.name,
    manifest_version: parsedManifest.version,
  });
}

export function endpointToolsFromManifest(manifest: EndpointManifestContract): readonly EndpointToolContract[] {
  const parsed = EndpointManifestContractSchema.parse(manifest);
  return parsed.routes.map((route) => endpointToolFromRoute(parsed, route));
}

export function validateEndpointToolInput(
  tool: EndpointToolContract,
  input: unknown
): EndpointToolInputValidationResult {
  const schema = tool.route.input_schema as { readonly [key: string]: unknown };
  if (schema.type !== "object") {
    return { ok: true, issues: [] };
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return {
      ok: false,
      issues: [{ code: "input-not-object", path: "$", message: "Endpoint tool input must be an object." }],
    };
  }

  const record = input as Record<string, unknown>;
  const required = Array.isArray(schema.required) ? schema.required.filter((key): key is string => typeof key === "string") : [];
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const issues: EndpointToolInputIssue[] = [];

  for (const key of required) {
    if (!(key in record)) {
      issues.push({ code: "missing-required-key", path: `$.${key}`, message: `Missing required input key ${key}.` });
    }
  }

  for (const [key, propertySchema] of Object.entries(properties)) {
    if (!(key in record) || !isRecord(propertySchema) || typeof propertySchema.type !== "string") continue;
    if (!matchesJsonSchemaType(record[key], propertySchema.type)) {
      issues.push({
        code: "type-mismatch",
        path: `$.${key}`,
        message: `Input key ${key} expected ${propertySchema.type}.`,
      });
    }
  }

  return issues.length === 0 ? { ok: true, issues: [] } : { ok: false, issues };
}

export function createEndpointToolInvocation(input: EndpointToolInvocationInput): EndpointToolInvocationResult {
  const validation = validateEndpointToolInput(input.tool, input.input);
  if (!validation.ok) {
    return {
      ok: false,
      code: "invalid-tool-input",
      issues: validation.issues,
      message: "Endpoint tool input failed route schema preflight.",
    };
  }

  const candidate = {
    route: input.tool.route.path,
    input: input.input,
    trace: createTraceContext(input.trace),
    payment_receipt: input.paymentReceipt,
  };

  const parsed = EndpointInvocationSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid-invocation",
      issues: [],
      message: z.prettifyError(parsed.error),
    };
  }

  return { ok: true, invocation: parsed.data, validation };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function matchesJsonSchemaType(value: unknown, type: string): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "object":
      return isRecord(value);
    case "array":
      return Array.isArray(value);
    case "null":
      return value === null;
    default:
      return true;
  }
}
