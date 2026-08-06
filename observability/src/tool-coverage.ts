import type { ObservationEvent } from "./types.js";

export interface ExpectedTool {
  readonly tool: string;
  readonly minCalls?: number | undefined;
  readonly requireSuccess?: boolean | undefined;
  readonly description?: string | undefined;
}

export type ToolCoverageStatus = "covered" | "missing" | "failed";

export interface ToolCoverageBucket {
  readonly tool: string;
  readonly status: ToolCoverageStatus;
  readonly expected_calls: number;
  readonly observed_calls: number;
  readonly successful_calls: number;
  readonly failed_calls: number;
  readonly first_seen_at?: string | undefined;
  readonly last_seen_at?: string | undefined;
  readonly description?: string | undefined;
}

export interface UnexpectedToolCall {
  readonly tool: string;
  readonly calls: number;
  readonly successful_calls: number;
  readonly failed_calls: number;
}

export interface ToolCoverageOptions {
  readonly includeUnexpected?: boolean | undefined;
  readonly countErroredToolCalls?: boolean | undefined;
  readonly limit?: number | undefined;
}

export interface ToolCoverageReport {
  readonly expected_tool_count: number;
  readonly covered_tool_count: number;
  readonly missing_tool_count: number;
  readonly failed_tool_count: number;
  readonly unexpected_tool_count: number;
  readonly observed_tool_call_count: number;
  readonly omitted_expected_tool_count: number;
  readonly buckets: readonly ToolCoverageBucket[];
  readonly unexpected: readonly UnexpectedToolCall[];
}

interface MutableSeen {
  tool: string;
  calls: number;
  successes: number;
  failures: number;
  firstSeenAt?: string | undefined;
  lastSeenAt?: string | undefined;
}

export function auditToolCoverage(
  events: readonly ObservationEvent[],
  expectedTools: readonly (ExpectedTool | string)[],
  options: ToolCoverageOptions = {}
): ToolCoverageReport {
  const includeUnexpected = options.includeUnexpected ?? true;
  const countErroredToolCalls = options.countErroredToolCalls ?? true;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  validateOptions(expectedTools, limit);

  const expected = normalizeExpected(expectedTools);
  const expectedNames = new Set(expected.map((tool) => tool.tool));
  const seen = collectToolCalls(events, countErroredToolCalls);

  const allBuckets = expected.map((tool) => buildBucket(tool, seen.get(tool.tool)))
    .sort((a, b) => {
      const byStatus = statusRank(b.status) - statusRank(a.status);
      if (byStatus !== 0) return byStatus;
      const byMissing = b.expected_calls - b.observed_calls - (a.expected_calls - a.observed_calls);
      if (byMissing !== 0) return byMissing;
      return a.tool.localeCompare(b.tool);
    });
  const buckets = allBuckets.slice(0, limit);

  const unexpected = includeUnexpected
    ? [...seen.values()]
      .filter((entry) => !expectedNames.has(entry.tool))
      .map((entry) => ({
        tool: entry.tool,
        calls: entry.calls,
        successful_calls: entry.successes,
        failed_calls: entry.failures
      }))
      .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool))
    : [];

  return {
    expected_tool_count: expected.length,
    covered_tool_count: allBuckets.filter((bucket) => bucket.status === "covered").length,
    missing_tool_count: allBuckets.filter((bucket) => bucket.status === "missing").length,
    failed_tool_count: allBuckets.filter((bucket) => bucket.status === "failed").length,
    unexpected_tool_count: unexpected.length,
    observed_tool_call_count: [...seen.values()].reduce((total, entry) => total + entry.calls, 0),
    omitted_expected_tool_count: Math.max(0, allBuckets.length - buckets.length),
    buckets,
    unexpected
  };
}

export function formatToolCoverage(report: ToolCoverageReport, label = "events"): string {
  const lines = [
    `SoulForge Tool Coverage — ${label}`,
    `Expected: ${String(report.expected_tool_count)}; covered=${String(report.covered_tool_count)}; missing=${String(report.missing_tool_count)}; failed=${String(report.failed_tool_count)}; observed_calls=${String(report.observed_tool_call_count)}`
  ];

  if (report.buckets.length === 0) {
    lines.push("No expected tools declared.");
  } else {
    lines.push("Expected tool status:");
    for (const bucket of report.buckets) {
      const window = bucket.first_seen_at === undefined
        ? "never"
        : bucket.first_seen_at === bucket.last_seen_at
          ? bucket.first_seen_at
          : `${bucket.first_seen_at} → ${bucket.last_seen_at ?? "?"}`;
      const note = bucket.description === undefined ? "" : ` — ${bucket.description}`;
      lines.push(
        `- ${bucket.tool}: ${bucket.status} observed=${String(bucket.observed_calls)}/${String(bucket.expected_calls)} success=${String(bucket.successful_calls)} failed=${String(bucket.failed_calls)} [${window}]${note}`
      );
    }
  }

  if (report.omitted_expected_tool_count > 0) {
    lines.push(`... ${String(report.omitted_expected_tool_count)} expected tool${report.omitted_expected_tool_count === 1 ? "" : "s"} omitted by limit.`);
  }

  if (report.unexpected.length > 0) {
    lines.push("Unexpected tool calls:");
    for (const tool of report.unexpected) {
      lines.push(`- ${tool.tool}: calls=${String(tool.calls)} success=${String(tool.successful_calls)} failed=${String(tool.failed_calls)}`);
    }
  }

  return lines.join("\n");
}

function normalizeExpected(expectedTools: readonly (ExpectedTool | string)[]): ExpectedTool[] {
  const names = new Set<string>();
  return expectedTools.map((entry) => {
    const expected = typeof entry === "string" ? { tool: entry } : entry;
    const tool = expected.tool.trim();
    if (tool.length === 0) {
      throw new Error("Tool coverage expected tool names must be non-empty");
    }
    if (names.has(tool)) {
      throw new Error(`Tool coverage expected tool '${tool}' is duplicated`);
    }
    names.add(tool);
    const minCalls = expected.minCalls ?? 1;
    if (!Number.isInteger(minCalls) || minCalls <= 0) {
      throw new Error(`Tool coverage minCalls for '${tool}' must be a positive integer`);
    }
    return {
      tool,
      minCalls,
      requireSuccess: expected.requireSuccess ?? true,
      description: expected.description
    };
  });
}

function collectToolCalls(events: readonly ObservationEvent[], countErroredToolCalls: boolean): Map<string, MutableSeen> {
  const seen = new Map<string, MutableSeen>();
  for (const event of events) {
    if (event.kind !== "tool_call" && !(countErroredToolCalls && event.kind === "error")) {
      continue;
    }
    const tool = (event.tool ?? event.name).trim();
    if (tool.length === 0) {
      continue;
    }
    const entry = seen.get(tool) ?? { tool, calls: 0, successes: 0, failures: 0 };
    entry.calls += 1;
    if (event.ok && event.kind !== "error") {
      entry.successes += 1;
    } else {
      entry.failures += 1;
    }
    entry.firstSeenAt = earlier(entry.firstSeenAt, event.at);
    entry.lastSeenAt = later(entry.lastSeenAt, event.at);
    seen.set(tool, entry);
  }
  return seen;
}

function buildBucket(expected: ExpectedTool, seen: MutableSeen | undefined): ToolCoverageBucket {
  const observedCalls = seen?.calls ?? 0;
  const successfulCalls = seen?.successes ?? 0;
  const failedCalls = seen?.failures ?? 0;
  const minCalls = expected.minCalls ?? 1;
  const requireSuccess = expected.requireSuccess ?? true;
  const enoughCalls = observedCalls >= minCalls;
  const enoughSuccess = !requireSuccess || successfulCalls > 0;
  const status: ToolCoverageStatus = enoughCalls && enoughSuccess
    ? "covered"
    : observedCalls === 0
      ? "missing"
      : "failed";

  return {
    tool: expected.tool,
    status,
    expected_calls: minCalls,
    observed_calls: observedCalls,
    successful_calls: successfulCalls,
    failed_calls: failedCalls,
    first_seen_at: seen?.firstSeenAt,
    last_seen_at: seen?.lastSeenAt,
    description: expected.description
  };
}

function validateOptions(expectedTools: readonly (ExpectedTool | string)[], limit: number): void {
  if (!Array.isArray(expectedTools)) {
    throw new Error("Tool coverage expectedTools must be an array");
  }
  if (limit === Number.POSITIVE_INFINITY) {
    return;
  }
  if (!Number.isFinite(limit) || limit <= 0 || !Number.isInteger(limit)) {
    throw new Error("Tool coverage limit must be a positive integer");
  }
}

function earlier(current: string | undefined, next: string): string {
  if (current === undefined) return next;
  return next < current ? next : current;
}

function later(current: string | undefined, next: string): string {
  if (current === undefined) return next;
  return next > current ? next : current;
}

function statusRank(status: ToolCoverageStatus): number {
  switch (status) {
    case "missing":
      return 3;
    case "failed":
      return 2;
    case "covered":
      return 1;
  }
}
