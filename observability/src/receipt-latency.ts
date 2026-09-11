import type { JsonObject, JsonValue, ObservationEvent } from "./types.js";

export type ReceiptLatencyStatus = "within_budget" | "late" | "missing";

export interface ReceiptLatencyOptions {
  readonly budgetMs?: number | undefined;
  readonly economicToolNames?: readonly string[] | undefined;
  readonly limit?: number | undefined;
}

export interface ReceiptLatencyBucket {
  readonly action_id: string;
  readonly trace_id: string;
  readonly tool: string;
  readonly status: ReceiptLatencyStatus;
  readonly action_at: string;
  readonly receipt_at?: string | undefined;
  readonly latency_ms?: number | undefined;
  readonly budget_ms: number;
  readonly receipt_id?: string | undefined;
  readonly idempotency_key?: string | undefined;
  readonly issue?: string | undefined;
}

export interface ReceiptLatencyReport {
  readonly action_count: number;
  readonly within_budget_count: number;
  readonly late_count: number;
  readonly missing_count: number;
  readonly omitted_action_count: number;
  readonly budget_ms: number;
  readonly buckets: readonly ReceiptLatencyBucket[];
}

interface ActionCandidate {
  readonly action_id: string;
  readonly trace_id: string;
  readonly tool: string;
  readonly at: string;
  readonly atMs: number;
  readonly receipt_id?: string | undefined;
  readonly idempotency_key?: string | undefined;
}

interface ReceiptCandidate {
  readonly trace_id: string;
  readonly at: string;
  readonly atMs: number;
  readonly receipt_id?: string | undefined;
  readonly idempotency_key?: string | undefined;
}

const DEFAULT_BUDGET_MS = 1000;

export function auditReceiptLatency(
  events: readonly ObservationEvent[],
  options: ReceiptLatencyOptions = {}
): ReceiptLatencyReport {
  const budgetMs = options.budgetMs ?? DEFAULT_BUDGET_MS;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateOptions(budgetMs, limit);

  const explicitTools = new Set((options.economicToolNames ?? []).map((tool) => tool.trim()).filter(Boolean));
  const actions = events.flatMap((event, index) => toAction(event, index, explicitTools));
  const receipts = events.flatMap(toReceipt);

  const allBuckets = actions.map((action) => buildBucket(action, receipts, budgetMs)).sort((a, b) => {
    const byStatus = statusRank(b.status) - statusRank(a.status);
    if (byStatus !== 0) return byStatus;
    const byLatency = (b.latency_ms ?? Number.POSITIVE_INFINITY) - (a.latency_ms ?? Number.POSITIVE_INFINITY);
    if (Number.isFinite(byLatency) && byLatency !== 0) return byLatency;
    return a.action_id.localeCompare(b.action_id);
  });
  const buckets = allBuckets.slice(0, limit);

  return {
    action_count: allBuckets.length,
    within_budget_count: allBuckets.filter((bucket) => bucket.status === "within_budget").length,
    late_count: allBuckets.filter((bucket) => bucket.status === "late").length,
    missing_count: allBuckets.filter((bucket) => bucket.status === "missing").length,
    omitted_action_count: Math.max(0, allBuckets.length - buckets.length),
    budget_ms: budgetMs,
    buckets
  };
}

export function formatReceiptLatency(report: ReceiptLatencyReport, label = "events"): string {
  const lines = [
    `SoulForge Receipt Latency — ${label}`,
    `Actions: ${String(report.action_count)}; within=${String(report.within_budget_count)}; late=${String(report.late_count)}; missing=${String(report.missing_count)}; budget=${String(report.budget_ms)}ms`
  ];

  if (report.buckets.length === 0) {
    lines.push("No economic actions found.");
  } else {
    lines.push("Receipt latency status:");
    for (const bucket of report.buckets) {
      const latency = bucket.latency_ms === undefined ? "n/a" : `${String(bucket.latency_ms)}ms`;
      const receipt = bucket.receipt_id === undefined ? "no receipt id" : `receipt=${bucket.receipt_id}`;
      const issue = bucket.issue === undefined ? "" : ` — ${bucket.issue}`;
      lines.push(`- ${bucket.tool}/${bucket.action_id}: ${bucket.status} latency=${latency} ${receipt} action_at=${bucket.action_at}${issue}`);
    }
  }

  if (report.omitted_action_count > 0) {
    lines.push(`... ${String(report.omitted_action_count)} action${report.omitted_action_count === 1 ? "" : "s"} omitted by limit.`);
  }

  return lines.join("\n");
}

function toAction(event: ObservationEvent, index: number, explicitTools: ReadonlySet<string>): readonly ActionCandidate[] {
  if (event.kind !== "tool_call") return [];
  const tool = (event.tool ?? event.name).trim();
  if (tool.length === 0) return [];
  const attrs = event.attributes;
  const economic = explicitTools.size > 0
    ? explicitTools.has(tool)
    : event.usdc_amount !== undefined || boolAttr(attrs, "economic") || stringAttr(attrs, "payment_required") === "true";
  if (!economic) return [];
  const atMs = Date.parse(event.at);
  if (!Number.isFinite(atMs)) return [];
  const receipt_id = firstString([
    stringAttr(attrs, "receipt_id"),
    stringAttr(attrs, "expected_receipt_id"),
    nestedString(attrs, "receipt", "receipt_id"),
    nestedString(attrs, "receipt", "id")
  ]);
  const idempotency_key = firstString([
    stringAttr(attrs, "idempotency_key"),
    stringAttr(attrs, "idempotencyKey"),
    nestedString(attrs, "receipt", "idempotency_key")
  ]);
  const action_id = firstString([stringAttr(attrs, "action_id"), idempotency_key, receipt_id]) ?? `${event.trace_id}:${tool}:${String(index)}`;
  return [{ action_id, trace_id: event.trace_id, tool, at: event.at, atMs, receipt_id, idempotency_key }];
}

function toReceipt(event: ObservationEvent): readonly ReceiptCandidate[] {
  if (event.kind !== "receipt") return [];
  const atMs = Date.parse(event.at);
  if (!Number.isFinite(atMs)) return [];
  const attrs = event.attributes;
  const receipt_id = firstString([
    stringAttr(attrs, "receipt_id"),
    stringAttr(attrs, "id"),
    nestedString(attrs, "receipt", "receipt_id"),
    nestedString(attrs, "receipt", "id")
  ]);
  const idempotency_key = firstString([
    stringAttr(attrs, "idempotency_key"),
    stringAttr(attrs, "idempotencyKey"),
    nestedString(attrs, "receipt", "idempotency_key")
  ]);
  return [{ trace_id: event.trace_id, at: event.at, atMs, receipt_id, idempotency_key }];
}

function buildBucket(action: ActionCandidate, receipts: readonly ReceiptCandidate[], budgetMs: number): ReceiptLatencyBucket {
  const receipt = findReceipt(action, receipts);
  if (receipt === undefined) {
    return {
      action_id: action.action_id,
      trace_id: action.trace_id,
      tool: action.tool,
      status: "missing",
      action_at: action.at,
      budget_ms: budgetMs,
      receipt_id: action.receipt_id,
      idempotency_key: action.idempotency_key,
      issue: "No matching receipt event was observed for this economic action."
    };
  }
  const latencyMs = Math.max(0, receipt.atMs - action.atMs);
  const status: ReceiptLatencyStatus = latencyMs <= budgetMs ? "within_budget" : "late";
  return {
    action_id: action.action_id,
    trace_id: action.trace_id,
    tool: action.tool,
    status,
    action_at: action.at,
    receipt_at: receipt.at,
    latency_ms: latencyMs,
    budget_ms: budgetMs,
    receipt_id: action.receipt_id ?? receipt.receipt_id,
    idempotency_key: action.idempotency_key ?? receipt.idempotency_key,
    issue: status === "late" ? "Receipt was emitted after the configured action latency budget." : undefined
  };
}

function findReceipt(action: ActionCandidate, receipts: readonly ReceiptCandidate[]): ReceiptCandidate | undefined {
  return receipts
    .filter((receipt) => receipt.trace_id === action.trace_id && receipt.atMs >= action.atMs)
    .filter((receipt) => {
      if (action.receipt_id !== undefined && receipt.receipt_id !== undefined) return action.receipt_id === receipt.receipt_id;
      if (action.idempotency_key !== undefined && receipt.idempotency_key !== undefined) return action.idempotency_key === receipt.idempotency_key;
      return action.receipt_id === undefined && action.idempotency_key === undefined;
    })
    .sort((a, b) => a.atMs - b.atMs)[0];
}

function validateOptions(budgetMs: number, limit: number): void {
  if (!Number.isFinite(budgetMs) || budgetMs < 0) throw new Error("receipt latency budgetMs must be a non-negative number");
  if (!Number.isFinite(limit) && limit !== Number.POSITIVE_INFINITY) throw new Error("receipt latency limit must be a positive number");
  if (limit <= 0) throw new Error("receipt latency limit must be a positive number");
}

function stringAttr(attrs: JsonObject | undefined, key: string): string | undefined {
  const value = attrs?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function nestedString(attrs: JsonObject | undefined, key: string, nestedKey: string): string | undefined {
  const nested = attrs?.[key];
  if (!isJsonObject(nested)) return undefined;
  const value = nested[nestedKey];
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function boolAttr(attrs: JsonObject | undefined, key: string): boolean {
  return attrs?.[key] === true;
}

function firstString(values: readonly (string | undefined)[]): string | undefined {
  return values.find((value) => value !== undefined && value.trim().length > 0);
}

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function statusRank(status: ReceiptLatencyStatus): number {
  switch (status) {
    case "missing": return 3;
    case "late": return 2;
    case "within_budget": return 1;
  }
}
