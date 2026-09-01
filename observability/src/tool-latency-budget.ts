import type { ObservationEvent } from "./types.js";

export type ToolLatencyBudgetStatus = "within_budget" | "over_budget" | "missing";

export interface ToolLatencyBudget {
  readonly tool: string;
  readonly budgetMs: number;
  readonly minCalls?: number | undefined;
  readonly description?: string | undefined;
}

export interface ToolLatencyBudgetBucket {
  readonly tool: string;
  readonly status: ToolLatencyBudgetStatus;
  readonly budget_ms: number;
  readonly observed_calls: number;
  readonly expected_calls: number;
  readonly over_budget_calls: number;
  readonly p50_ms?: number | undefined;
  readonly p95_ms?: number | undefined;
  readonly max_ms?: number | undefined;
  readonly first_seen_at?: string | undefined;
  readonly last_seen_at?: string | undefined;
  readonly description?: string | undefined;
}

export interface ToolLatencyBudgetOptions {
  readonly requireAllCallsWithinBudget?: boolean | undefined;
  readonly includeUntimedCalls?: boolean | undefined;
  readonly limit?: number | undefined;
}

export interface ToolLatencyBudgetReport {
  readonly expected_tool_count: number;
  readonly within_budget_tool_count: number;
  readonly over_budget_tool_count: number;
  readonly missing_tool_count: number;
  readonly observed_tool_call_count: number;
  readonly untimed_tool_call_count: number;
  readonly omitted_tool_count: number;
  readonly buckets: readonly ToolLatencyBudgetBucket[];
}

interface MutableToolLatency {
  tool: string;
  durations: number[];
  untimedCalls: number;
  firstSeenAt?: string | undefined;
  lastSeenAt?: string | undefined;
}

export function auditToolLatencyBudgets(
  events: readonly ObservationEvent[],
  budgets: readonly ToolLatencyBudget[],
  options: ToolLatencyBudgetOptions = {}
): ToolLatencyBudgetReport {
  const requireAllCallsWithinBudget = options.requireAllCallsWithinBudget ?? false;
  const includeUntimedCalls = options.includeUntimedCalls ?? true;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateInputs(budgets, limit);

  const observed = collectToolLatency(events, includeUntimedCalls);
  const allBuckets = budgets.map((budget) => buildBucket(budget, observed.get(budget.tool), requireAllCallsWithinBudget))
    .sort((a, b) => {
      const byStatus = statusRank(b.status) - statusRank(a.status);
      if (byStatus !== 0) return byStatus;
      const byOver = b.over_budget_calls - a.over_budget_calls;
      if (byOver !== 0) return byOver;
      const byP95 = (b.p95_ms ?? -1) - (a.p95_ms ?? -1);
      if (byP95 !== 0) return byP95;
      return a.tool.localeCompare(b.tool);
    });

  const buckets = allBuckets.slice(0, limit);
  const observedCounts = [...observed.values()].reduce(
    (acc, entry) => ({
      calls: acc.calls + entry.durations.length + entry.untimedCalls,
      untimed: acc.untimed + entry.untimedCalls
    }),
    { calls: 0, untimed: 0 }
  );

  return {
    expected_tool_count: budgets.length,
    within_budget_tool_count: allBuckets.filter((bucket) => bucket.status === "within_budget").length,
    over_budget_tool_count: allBuckets.filter((bucket) => bucket.status === "over_budget").length,
    missing_tool_count: allBuckets.filter((bucket) => bucket.status === "missing").length,
    observed_tool_call_count: observedCounts.calls,
    untimed_tool_call_count: observedCounts.untimed,
    omitted_tool_count: Math.max(0, allBuckets.length - buckets.length),
    buckets
  };
}

export function formatToolLatencyBudgets(report: ToolLatencyBudgetReport, label = "events"): string {
  const lines = [
    `SoulForge Tool Latency Budgets — ${label}`,
    `Expected: ${String(report.expected_tool_count)}; within=${String(report.within_budget_tool_count)}; over=${String(report.over_budget_tool_count)}; missing=${String(report.missing_tool_count)}; observed_calls=${String(report.observed_tool_call_count)}; untimed=${String(report.untimed_tool_call_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No tool latency budgets declared.");
  } else {
    lines.push("Tool latency status:");
    for (const bucket of report.buckets) {
      const window = bucket.first_seen_at === undefined
        ? "never"
        : bucket.first_seen_at === bucket.last_seen_at
          ? bucket.first_seen_at
          : `${bucket.first_seen_at} → ${bucket.last_seen_at ?? "?"}`;
      const p95 = bucket.p95_ms === undefined ? "n/a" : `${String(bucket.p95_ms)}ms`;
      const max = bucket.max_ms === undefined ? "n/a" : `${String(bucket.max_ms)}ms`;
      const note = bucket.description === undefined ? "" : ` — ${bucket.description}`;
      lines.push(`- ${bucket.tool}: ${bucket.status} budget=${String(bucket.budget_ms)}ms calls=${String(bucket.observed_calls)}/${String(bucket.expected_calls)} over=${String(bucket.over_budget_calls)} p95=${p95} max=${max} [${window}]${note}`);
    }
  }

  if (report.omitted_tool_count > 0) {
    lines.push(`... ${String(report.omitted_tool_count)} tool budget${report.omitted_tool_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function collectToolLatency(events: readonly ObservationEvent[], includeUntimedCalls: boolean): Map<string, MutableToolLatency> {
  const observed = new Map<string, MutableToolLatency>();
  for (const event of events) {
    if (event.kind !== "tool_call") continue;
    const tool = (event.tool ?? event.name).trim();
    if (tool.length === 0) continue;
    const entry = observed.get(tool) ?? { tool, durations: [], untimedCalls: 0 };
    if (event.duration_ms === undefined) {
      if (includeUntimedCalls) entry.untimedCalls += 1;
    } else if (Number.isFinite(event.duration_ms) && event.duration_ms >= 0) {
      entry.durations.push(event.duration_ms);
    }
    entry.firstSeenAt = earlier(entry.firstSeenAt, event.at);
    entry.lastSeenAt = later(entry.lastSeenAt, event.at);
    observed.set(tool, entry);
  }
  return observed;
}

function buildBucket(
  budget: ToolLatencyBudget,
  observed: MutableToolLatency | undefined,
  requireAllCallsWithinBudget: boolean
): ToolLatencyBudgetBucket {
  const expectedCalls = budget.minCalls ?? 1;
  const durations = [...(observed?.durations ?? [])].sort((a, b) => a - b);
  const observedCalls = durations.length + (observed?.untimedCalls ?? 0);
  const overBudgetCalls = durations.filter((duration) => duration > budget.budgetMs).length;
  const p95 = percentile(durations, 0.95);
  const status: ToolLatencyBudgetStatus = observedCalls < expectedCalls || durations.length === 0
    ? "missing"
    : requireAllCallsWithinBudget
      ? overBudgetCalls === 0 ? "within_budget" : "over_budget"
      : (p95 ?? 0) <= budget.budgetMs ? "within_budget" : "over_budget";

  return {
    tool: budget.tool,
    status,
    budget_ms: budget.budgetMs,
    observed_calls: observedCalls,
    expected_calls: expectedCalls,
    over_budget_calls: overBudgetCalls,
    p50_ms: percentile(durations, 0.5),
    p95_ms: p95,
    max_ms: durations.at(-1),
    first_seen_at: observed?.firstSeenAt,
    last_seen_at: observed?.lastSeenAt,
    description: budget.description
  };
}

function validateInputs(budgets: readonly ToolLatencyBudget[], limit: number): void {
  if (!Array.isArray(budgets)) {
    throw new Error("Tool latency budgets must be an array");
  }
  const names = new Set<string>();
  for (const budget of budgets) {
    if (budget.tool.trim().length === 0) {
      throw new Error("Tool latency budget tool names must be non-empty");
    }
    if (names.has(budget.tool)) {
      throw new Error(`Tool latency budget for '${budget.tool}' is duplicated`);
    }
    names.add(budget.tool);
    if (!Number.isFinite(budget.budgetMs) || budget.budgetMs < 0) {
      throw new Error(`Tool latency budget for '${budget.tool}' must be a non-negative number`);
    }
    if (budget.minCalls !== undefined && (!Number.isInteger(budget.minCalls) || budget.minCalls <= 0)) {
      throw new Error(`Tool latency minCalls for '${budget.tool}' must be a positive integer`);
    }
  }
  if (limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("Tool latency budget limit must be a positive integer");
  }
}

function percentile(values: readonly number[], q: number): number | undefined {
  if (values.length === 0) return undefined;
  const index = Math.ceil(values.length * q) - 1;
  return values[Math.max(0, Math.min(values.length - 1, index))];
}

function earlier(current: string | undefined, next: string): string {
  if (current === undefined) return next;
  return next < current ? next : current;
}

function later(current: string | undefined, next: string): string {
  if (current === undefined) return next;
  return next > current ? next : current;
}

function statusRank(status: ToolLatencyBudgetStatus): number {
  switch (status) {
    case "missing":
      return 3;
    case "over_budget":
      return 2;
    case "within_budget":
      return 1;
  }
}
