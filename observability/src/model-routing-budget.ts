import type { ObservationEvent } from "./types.js";

export type ModelRoutingBudgetDimension = "agent_role" | "agent_name" | "model" | "session_id" | "trace_id" | "soul_version";

export interface ModelRoleBudget {
  readonly role: string;
  readonly allowedModels?: readonly string[] | undefined;
  readonly maxCostUsd?: number | undefined;
}

export interface ModelRoutingBudgetOptions {
  readonly dimension?: ModelRoutingBudgetDimension | undefined;
  readonly roleBudgets?: readonly ModelRoleBudget[] | undefined;
  readonly requireRole?: boolean | undefined;
  readonly limit?: number | undefined;
}

export interface ModelRoutingBudgetBucket {
  readonly key: string;
  readonly dimension: ModelRoutingBudgetDimension;
  readonly event_count: number;
  readonly violation_count: number;
  readonly disallowed_model_count: number;
  readonly missing_role_count: number;
  readonly unknown_role_count: number;
  readonly over_budget_count: number;
  readonly cost_usd: number;
  readonly models: readonly ModelCount[];
  readonly roles: readonly ModelCount[];
}

export interface ModelRoutingBudgetReport {
  readonly dimension: ModelRoutingBudgetDimension;
  readonly event_count: number;
  readonly violation_count: number;
  readonly disallowed_model_count: number;
  readonly missing_role_count: number;
  readonly unknown_role_count: number;
  readonly over_budget_count: number;
  readonly malformed_field_count: number;
  readonly cost_usd: number;
  readonly bucket_count: number;
  readonly omitted_bucket_count: number;
  readonly buckets: readonly ModelRoutingBudgetBucket[];
}

interface ModelCount {
  readonly name: string;
  readonly count: number;
}

interface ExtractedModelRoute {
  readonly model?: string | undefined;
  readonly agent_role?: string | undefined;
  readonly agent_name?: string | undefined;
  readonly malformed_field_count: number;
}

interface NormalizedRoleBudget {
  readonly role: string;
  readonly allowedModels?: ReadonlySet<string> | undefined;
  readonly maxCostUsd?: number | undefined;
}

interface RouteEvaluation {
  readonly violation_count: number;
  readonly disallowed_model_count: number;
  readonly missing_role_count: number;
  readonly unknown_role_count: number;
  readonly over_budget_count: number;
}

interface MutableBucket {
  readonly key: string;
  event_count: number;
  violation_count: number;
  disallowed_model_count: number;
  missing_role_count: number;
  unknown_role_count: number;
  over_budget_count: number;
  cost_usd: number;
  models: Map<string, number>;
  roles: Map<string, number>;
}

const MODEL_FIELDS = ["model", "selected_model", "response_model"] as const;
const ROLE_FIELDS = ["agent_role", "subagent_role", "role"] as const;
const NAME_FIELDS = ["agent_name", "subagent_name", "agent"] as const;

export function auditModelRoutingBudget(
  events: readonly ObservationEvent[],
  options: ModelRoutingBudgetOptions = {}
): ModelRoutingBudgetReport {
  const dimension = options.dimension ?? "agent_role";
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateLimit(limit);
  const roleBudgets = normalizeRoleBudgets(options.roleBudgets ?? []);
  const requireRole = options.requireRole ?? roleBudgets.size > 0;

  const buckets = new Map<string, MutableBucket>();
  let eventCount = 0;
  let violationCount = 0;
  let disallowedModelCount = 0;
  let missingRoleCount = 0;
  let unknownRoleCount = 0;
  let overBudgetCount = 0;
  let malformedFieldCount = 0;
  let costUsd = 0;

  for (const event of events) {
    const route = extractModelRoute(event);
    if (route === undefined) continue;

    const cost = validCost(event.cost_usd);
    const evaluation = evaluateRoute(route, cost, roleBudgets, requireRole);
    const key = dimensionKey(event, route, dimension);
    const bucket = buckets.get(key) ?? createBucket(key);

    bucket.event_count += 1;
    bucket.violation_count += evaluation.violation_count;
    bucket.disallowed_model_count += evaluation.disallowed_model_count;
    bucket.missing_role_count += evaluation.missing_role_count;
    bucket.unknown_role_count += evaluation.unknown_role_count;
    bucket.over_budget_count += evaluation.over_budget_count;
    bucket.cost_usd += cost;
    bucket.models.set(route.model ?? "unknown-model", (bucket.models.get(route.model ?? "unknown-model") ?? 0) + 1);
    bucket.roles.set(route.agent_role ?? "unknown-role", (bucket.roles.get(route.agent_role ?? "unknown-role") ?? 0) + 1);
    buckets.set(key, bucket);

    eventCount += 1;
    violationCount += evaluation.violation_count;
    disallowedModelCount += evaluation.disallowed_model_count;
    missingRoleCount += evaluation.missing_role_count;
    unknownRoleCount += evaluation.unknown_role_count;
    overBudgetCount += evaluation.over_budget_count;
    malformedFieldCount += route.malformed_field_count;
    costUsd += cost;
  }

  const frozen = [...buckets.values()]
    .map((bucket) => freezeBucket(bucket, dimension))
    .sort((a, b) => {
      const byViolations = b.violation_count - a.violation_count;
      if (byViolations !== 0) return byViolations;
      const byCost = b.cost_usd - a.cost_usd;
      if (byCost !== 0) return byCost;
      const byEvents = b.event_count - a.event_count;
      if (byEvents !== 0) return byEvents;
      return a.key.localeCompare(b.key);
    });
  const visible = frozen.slice(0, limit);

  return {
    dimension,
    event_count: eventCount,
    violation_count: violationCount,
    disallowed_model_count: disallowedModelCount,
    missing_role_count: missingRoleCount,
    unknown_role_count: unknownRoleCount,
    over_budget_count: overBudgetCount,
    malformed_field_count: malformedFieldCount,
    cost_usd: roundUsd(costUsd),
    bucket_count: frozen.length,
    omitted_bucket_count: Math.max(0, frozen.length - visible.length),
    buckets: visible
  };
}

export function formatModelRoutingBudget(report: ModelRoutingBudgetReport, label = "model routing budget"): string {
  const lines = [
    `SoulForge Model Routing Budget — ${label}`,
    `Dimension: ${report.dimension}`,
    `Events: ${String(report.event_count)}; violations=${String(report.violation_count)} disallowed_model=${String(report.disallowed_model_count)} missing_role=${String(report.missing_role_count)} unknown_role=${String(report.unknown_role_count)} over_budget=${String(report.over_budget_count)} malformed_fields=${String(report.malformed_field_count)} cost_usd=${report.cost_usd.toFixed(6)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No model-routing telemetry found.");
    return lines.join("\n");
  }

  lines.push("Buckets:");
  for (const bucket of report.buckets) {
    const models = bucket.models.map((entry) => `${entry.name}:${String(entry.count)}`).join(", ");
    const roles = bucket.roles.map((entry) => `${entry.name}:${String(entry.count)}`).join(", ");
    lines.push(
      `- ${bucket.key}: events=${String(bucket.event_count)} violations=${String(bucket.violation_count)} disallowed=${String(bucket.disallowed_model_count)} missing_role=${String(bucket.missing_role_count)} unknown_role=${String(bucket.unknown_role_count)} over_budget=${String(bucket.over_budget_count)} cost_usd=${bucket.cost_usd.toFixed(6)} models=[${models}] roles=[${roles}]`
    );
  }

  if (report.omitted_bucket_count > 0) {
    lines.push(`... ${String(report.omitted_bucket_count)} bucket${report.omitted_bucket_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function extractModelRoute(event: ObservationEvent): ExtractedModelRoute | undefined {
  let malformed = 0;
  const model = firstStringAttribute(event, MODEL_FIELDS, () => { malformed += 1; });
  const agentRole = firstStringAttribute(event, ROLE_FIELDS, () => { malformed += 1; });
  const agentName = firstStringAttribute(event, NAME_FIELDS, () => { malformed += 1; });

  if (model === undefined && event.upstream === undefined && event.kind !== "generation" && event.cost_usd === undefined && malformed === 0) {
    return undefined;
  }

  return {
    model,
    agent_role: agentRole,
    agent_name: agentName,
    malformed_field_count: malformed
  };
}

function evaluateRoute(
  route: ExtractedModelRoute,
  costUsd: number,
  roleBudgets: ReadonlyMap<string, NormalizedRoleBudget>,
  requireRole: boolean
): RouteEvaluation {
  let disallowedModel = 0;
  let missingRole = 0;
  let unknownRole = 0;
  let overBudget = 0;

  if (route.agent_role === undefined) {
    if (requireRole) missingRole = 1;
  } else {
    const budget = roleBudgets.get(normalize(route.agent_role));
    if (budget === undefined) {
      if (roleBudgets.size > 0) unknownRole = 1;
    } else {
      const normalizedModel = route.model === undefined ? undefined : normalize(route.model);
      if (budget.allowedModels !== undefined && (normalizedModel === undefined || !budget.allowedModels.has(normalizedModel))) {
        disallowedModel = 1;
      }
      if (budget.maxCostUsd !== undefined && costUsd > budget.maxCostUsd) {
        overBudget = 1;
      }
    }
  }

  return {
    violation_count: disallowedModel + missingRole + unknownRole + overBudget,
    disallowed_model_count: disallowedModel,
    missing_role_count: missingRole,
    unknown_role_count: unknownRole,
    over_budget_count: overBudget
  };
}

function normalizeRoleBudgets(budgets: readonly ModelRoleBudget[]): ReadonlyMap<string, NormalizedRoleBudget> {
  const normalized = new Map<string, NormalizedRoleBudget>();
  for (const budget of budgets) {
    const role = budget.role.trim();
    if (role.length === 0) throw new Error("role budget role must be non-empty");
    const key = normalize(role);
    if (normalized.has(key)) throw new Error(`duplicate role budget: ${role}`);
    if (budget.maxCostUsd !== undefined && (!Number.isFinite(budget.maxCostUsd) || budget.maxCostUsd < 0)) {
      throw new Error(`invalid maxCostUsd for role ${role}`);
    }
    const allowedModels = budget.allowedModels === undefined ? undefined : normalizeList(budget.allowedModels, `role ${role} allowedModels`);
    const entry: NormalizedRoleBudget = budget.maxCostUsd === undefined
      ? { role, allowedModels }
      : { role, allowedModels, maxCostUsd: budget.maxCostUsd };
    normalized.set(key, entry);
  }
  return normalized;
}

function normalizeList(values: readonly string[], label: string): ReadonlySet<string> {
  const set = new Set<string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed.length === 0) throw new Error(`${label} contains an empty value`);
    const key = normalize(trimmed);
    if (set.has(key)) throw new Error(`${label} contains duplicate value: ${trimmed}`);
    set.add(key);
  }
  return set;
}

function dimensionKey(event: ObservationEvent, route: ExtractedModelRoute, dimension: ModelRoutingBudgetDimension): string {
  switch (dimension) {
    case "agent_role": return route.agent_role ?? "unknown-role";
    case "agent_name": return route.agent_name ?? "unknown-agent";
    case "model": return route.model ?? "unknown-model";
    case "session_id": return event.session_id?.trim() || "unknown-session";
    case "trace_id": return event.trace_id.trim() || "unknown-trace";
    case "soul_version": return event.soul_version?.trim() || "unknown-soul";
  }
}

function createBucket(key: string): MutableBucket {
  return {
    key,
    event_count: 0,
    violation_count: 0,
    disallowed_model_count: 0,
    missing_role_count: 0,
    unknown_role_count: 0,
    over_budget_count: 0,
    cost_usd: 0,
    models: new Map<string, number>(),
    roles: new Map<string, number>()
  };
}

function freezeBucket(bucket: MutableBucket, dimension: ModelRoutingBudgetDimension): ModelRoutingBudgetBucket {
  return {
    key: bucket.key,
    dimension,
    event_count: bucket.event_count,
    violation_count: bucket.violation_count,
    disallowed_model_count: bucket.disallowed_model_count,
    missing_role_count: bucket.missing_role_count,
    unknown_role_count: bucket.unknown_role_count,
    over_budget_count: bucket.over_budget_count,
    cost_usd: roundUsd(bucket.cost_usd),
    models: sortedCounts(bucket.models),
    roles: sortedCounts(bucket.roles)
  };
}

function sortedCounts(counts: ReadonlyMap<string, number>): readonly ModelCount[] {
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => {
      const byCount = b.count - a.count;
      if (byCount !== 0) return byCount;
      return a.name.localeCompare(b.name);
    });
}

function firstStringAttribute(event: ObservationEvent, fields: readonly string[], onMalformed: () => void): string | undefined {
  for (const field of fields) {
    const value = field === "upstream" ? event.upstream : event.attributes?.[field];
    if (value === undefined) continue;
    if (typeof value !== "string") {
      onMalformed();
      continue;
    }
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      onMalformed();
      continue;
    }
    return trimmed;
  }
  return undefined;
}

function validCost(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return value;
}

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function validateLimit(limit: number): void {
  if (limit === Number.POSITIVE_INFINITY) return;
  if (!Number.isInteger(limit) || limit <= 0) throw new Error("limit must be a positive integer");
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

