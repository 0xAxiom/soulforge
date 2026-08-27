import { z } from "zod";
import { EndpointManifestContractSchema, type EndpointManifestContract } from "./contracts.js";

export const EndpointInitializationIssueCodeSchema = z.enum([
  "manifest_invalid",
  "duplicate_route",
  "missing_payment_env",
  "missing_api_key_credentials_env",
  "missing_webhook_secret_env",
  "duplicate_required_tool",
  "missing_required_tool"
]);

export type EndpointInitializationIssueCode = z.infer<typeof EndpointInitializationIssueCodeSchema>;

export interface EndpointRequiredTool {
  name: string;
  available: boolean;
  purpose?: string;
}

export interface EndpointInitializationIssue {
  code: EndpointInitializationIssueCode;
  message: string;
  route?: string;
  method?: string;
  env?: string;
  tool?: string;
  detail?: string;
}

export interface EndpointInitializationReceipt {
  endpoint_name: string;
  version: string;
  checked_at: string;
  route_count: number;
  ready_route_count: number;
  required_tool_count: number;
  required_tools: string[];
  payment_envs_checked: string[];
  api_key_envs_checked: string[];
  webhook_secret_envs_checked: string[];
}

export interface CheckEndpointInitializationInput {
  manifest: unknown;
  env?: Record<string, string | undefined>;
  requiredTools?: readonly EndpointRequiredTool[];
  apiKeyCredentialEnvNames?: readonly string[];
  webhookSecretEnvNames?: readonly string[];
  now?: Date;
}

export type EndpointInitializationResult =
  | {
      ok: true;
      manifest: EndpointManifestContract;
      receipt: EndpointInitializationReceipt;
      issues: [];
    }
  | {
      ok: false;
      manifest?: EndpointManifestContract;
      receipt?: EndpointInitializationReceipt;
      issues: EndpointInitializationIssue[];
    };

const DEFAULT_API_KEY_ENVS = ["API_KEY_SHA256"] as const;
const DEFAULT_WEBHOOK_SECRET_ENVS = ["WEBHOOK_SECRET"] as const;

function hasEnvValue(env: Record<string, string | undefined>, name: string): boolean {
  const value = env[name];
  return typeof value === "string" && value.trim().length > 0;
}

function normalizedUnique(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter((value) => value.length > 0))].sort();
}

function buildManifestInvalidIssues(error: z.ZodError): EndpointInitializationIssue[] {
  return error.issues.map((issue) => ({
    code: "manifest_invalid",
    message: `Endpoint manifest invalid at ${issue.path.join(".") || "root"}: ${issue.message}`,
    detail: issue.code,
  }));
}

export function checkEndpointInitialization(input: CheckEndpointInitializationInput): EndpointInitializationResult {
  const parsed = EndpointManifestContractSchema.safeParse(input.manifest);
  if (!parsed.success) {
    return { ok: false, issues: buildManifestInvalidIssues(parsed.error) };
  }

  const manifest = parsed.data;
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  const apiKeyEnvNames = normalizedUnique(input.apiKeyCredentialEnvNames ?? DEFAULT_API_KEY_ENVS);
  const webhookSecretEnvNames = normalizedUnique(input.webhookSecretEnvNames ?? DEFAULT_WEBHOOK_SECRET_ENVS);
  const paymentEnvNames = normalizedUnique(
    manifest.routes.flatMap((route) => (route.auth === "x402" && route.payment !== undefined ? [route.payment.pay_to_env] : []))
  );
  const issues: EndpointInitializationIssue[] = [];

  const routeKeys = new Set<string>();
  for (const route of manifest.routes) {
    const routeKey = `${route.method} ${route.path}`;
    if (routeKeys.has(routeKey)) {
      issues.push({
        code: "duplicate_route",
        message: `Duplicate endpoint route ${routeKey}`,
        method: route.method,
        route: route.path,
      });
    }
    routeKeys.add(routeKey);

    if (route.auth === "x402" && route.payment !== undefined && !hasEnvValue(env, route.payment.pay_to_env)) {
      issues.push({
        code: "missing_payment_env",
        message: `Paid route ${routeKey} requires ${route.payment.pay_to_env} before startup`,
        method: route.method,
        route: route.path,
        env: route.payment.pay_to_env,
      });
    }

    if (route.auth === "api-key" && !apiKeyEnvNames.some((name) => hasEnvValue(env, name))) {
      issues.push({
        code: "missing_api_key_credentials_env",
        message: `API-key route ${routeKey} has no configured credential digest env`,
        method: route.method,
        route: route.path,
        env: apiKeyEnvNames.join(","),
      });
    }

    if (route.auth === "webhook" && !webhookSecretEnvNames.some((name) => hasEnvValue(env, name))) {
      issues.push({
        code: "missing_webhook_secret_env",
        message: `Webhook route ${routeKey} has no configured signing secret env`,
        method: route.method,
        route: route.path,
        env: webhookSecretEnvNames.join(","),
      });
    }
  }

  const toolNames = new Set<string>();
  const requiredTools = input.requiredTools ?? [];
  for (const tool of requiredTools) {
    const name = tool.name.trim();
    if (name.length === 0) continue;
    if (toolNames.has(name)) {
      issues.push({
        code: "duplicate_required_tool",
        message: `Required tool ${name} was declared more than once`,
        tool: name,
      });
    }
    toolNames.add(name);
    if (!tool.available) {
      issues.push({
        code: "missing_required_tool",
        message: `Required tool ${name} is unavailable before endpoint startup`,
        tool: name,
      });
    }
  }

  const readyRouteKeys = new Set<string>();
  for (const route of manifest.routes) {
    const hasRouteIssue = issues.some((issue) => issue.route === route.path && issue.method === route.method);
    if (!hasRouteIssue) readyRouteKeys.add(`${route.method} ${route.path}`);
  }

  const receipt: EndpointInitializationReceipt = {
    endpoint_name: manifest.name,
    version: manifest.version,
    checked_at: now.toISOString(),
    route_count: manifest.routes.length,
    ready_route_count: readyRouteKeys.size,
    required_tool_count: toolNames.size,
    required_tools: [...toolNames].sort(),
    payment_envs_checked: paymentEnvNames,
    api_key_envs_checked: apiKeyEnvNames,
    webhook_secret_envs_checked: webhookSecretEnvNames,
  };

  if (issues.length > 0) {
    return { ok: false, manifest, receipt, issues };
  }

  return { ok: true, manifest, receipt, issues: [] };
}
