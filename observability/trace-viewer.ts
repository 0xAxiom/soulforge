#!/usr/bin/env node
/**
 * observability/trace-viewer.ts — render JSONL events as a trace tree.
 *
 * Groups events by trace_id → session_id → turn_id and renders a tree that
 * shows timing, cost, ok/fail status, and tool calls per turn. Useful for
 * understanding why an agent run failed or how turns relate to each other.
 *
 * Usage:
 *   npx tsx observability/trace-viewer.ts                        # today's file
 *   npx tsx observability/trace-viewer.ts --date 2026-06-23      # specific date
 *   npx tsx observability/trace-viewer.ts --path /tmp/run.jsonl  # explicit file
 *   npx tsx observability/trace-viewer.ts --trace <trace_id>     # filter one trace
 *   npx tsx observability/trace-viewer.ts --json                 # machine-readable JSON
 */

import { readFileSync } from "node:fs";
import { dailyObservabilityPath, readJsonlEvents } from "./src/jsonl.js";
import type { ObservationEvent } from "./src/types.js";

// ─── Arg parsing ──────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
let targetPath: string | undefined;
let filterTrace: string | undefined;
let jsonMode = false;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--date" && args[i + 1]) {
    const dateStr = args[++i] as string;
    const parsed = new Date(dateStr);
    if (isNaN(parsed.getTime())) {
      console.error(`Invalid date: ${dateStr}. Expected YYYY-MM-DD.`);
      process.exit(1);
    }
    targetPath = dailyObservabilityPath(undefined, parsed);
  } else if (arg === "--path" && args[i + 1]) {
    targetPath = args[++i] as string;
  } else if (arg === "--trace" && args[i + 1]) {
    filterTrace = args[++i] as string;
  } else if (arg === "--json") {
    jsonMode = true;
  } else if (arg === "--help" || arg === "-h") {
    console.log(
      [
        "Usage: npx tsx observability/trace-viewer.ts [options]",
        "",
        "Options:",
        "  --date YYYY-MM-DD   Read events from the daily file for this date",
        "  --path <file>       Read events from an explicit JSONL file path",
        "  --trace <id>        Filter to a single trace_id",
        "  --json              Output machine-readable JSON instead of a tree",
        "  --help, -h          Show this help",
        "",
        "Defaults to today's observability file (~/.soulforge/obs/YYYY-MM-DD.jsonl).",
        "Override the directory with SOULFORGE_OBS_DIR.",
      ].join("\n")
    );
    process.exit(0);
  }
}

const resolvedPath = targetPath ?? dailyObservabilityPath();

// ─── Read events ──────────────────────────────────────────────────────────────

let raw: string;
try {
  raw = readFileSync(resolvedPath, "utf8");
} catch (err) {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === "ENOENT") {
    console.error(`No observability file at: ${resolvedPath}`);
    console.error("Run an agent first, or pass --path to a JSONL file.");
  } else {
    console.error(`Failed to read ${resolvedPath}: ${String(err)}`);
  }
  process.exit(1);
}

const allEvents = readJsonlEvents(raw);

// ─── Types ────────────────────────────────────────────────────────────────────

interface TurnNode {
  readonly turn_id: string;
  readonly parent_turn_id: string | undefined;
  readonly events: ObservationEvent[];
  readonly children: TurnNode[];
}

interface SessionNode {
  readonly session_id: string;
  readonly turns: TurnNode[];
  readonly rootTurns: TurnNode[];
  readonly ungroupedEvents: ObservationEvent[];
}

interface TraceNode {
  readonly trace_id: string;
  readonly sessions: SessionNode[];
  readonly ungroupedEvents: ObservationEvent[];
}

interface TraceTree {
  readonly traces: TraceNode[];
  readonly total_events: number;
}

// ─── Build tree ───────────────────────────────────────────────────────────────

function buildTree(events: readonly ObservationEvent[], traceFilter?: string): TraceTree {
  const filtered = traceFilter
    ? events.filter((e) => e.trace_id === traceFilter)
    : events;

  // Group by trace_id
  const byTrace = new Map<string, ObservationEvent[]>();
  for (const event of filtered) {
    const bucket = byTrace.get(event.trace_id) ?? [];
    bucket.push(event);
    byTrace.set(event.trace_id, bucket);
  }

  const traces: TraceNode[] = [];

  for (const [trace_id, traceEvents] of byTrace) {
    // Group by session_id
    const bySession = new Map<string, ObservationEvent[]>();
    const ungroupedTrace: ObservationEvent[] = [];

    for (const event of traceEvents) {
      if (event.session_id) {
        const bucket = bySession.get(event.session_id) ?? [];
        bucket.push(event);
        bySession.set(event.session_id, bucket);
      } else {
        ungroupedTrace.push(event);
      }
    }

    const sessions: SessionNode[] = [];

    for (const [session_id, sessionEvents] of bySession) {
      // Group by turn_id
      const byTurn = new Map<string, ObservationEvent[]>();
      const ungroupedSession: ObservationEvent[] = [];

      for (const event of sessionEvents) {
        if (event.turn_id) {
          const bucket = byTurn.get(event.turn_id) ?? [];
          bucket.push(event);
          byTurn.set(event.turn_id, bucket);
        } else {
          ungroupedSession.push(event);
        }
      }

      // Build turn nodes
      const turnMap = new Map<string, TurnNode>();
      for (const [turn_id, turnEvents] of byTurn) {
        const parent_turn_id = turnEvents[0]?.parent_turn_id;
        turnMap.set(turn_id, {
          turn_id,
          parent_turn_id,
          events: turnEvents,
          children: [],
        });
      }

      // Wire parent → children (mutate children array)
      const rootTurns: TurnNode[] = [];
      for (const node of turnMap.values()) {
        if (node.parent_turn_id && turnMap.has(node.parent_turn_id)) {
          (turnMap.get(node.parent_turn_id)!.children as TurnNode[]).push(node);
        } else {
          rootTurns.push(node);
        }
      }

      sessions.push({
        session_id,
        turns: [...turnMap.values()],
        rootTurns,
        ungroupedEvents: ungroupedSession,
      });
    }

    traces.push({
      trace_id,
      sessions,
      ungroupedEvents: ungroupedTrace,
    });
  }

  return { traces, total_events: filtered.length };
}

// ─── Metrics helpers ─────────────────────────────────────────────────────────

function sumCost(events: ObservationEvent[]): number {
  return events.reduce((acc, e) => acc + (e.cost_usd ?? 0), 0);
}

function totalDuration(events: ObservationEvent[]): number {
  return events.reduce((acc, e) => acc + (e.duration_ms ?? 0), 0);
}

function okCount(events: ObservationEvent[]): { ok: number; fail: number } {
  return events.reduce(
    (acc, e) => ({ ok: acc.ok + (e.ok ? 1 : 0), fail: acc.fail + (e.ok ? 0 : 1) }),
    { ok: 0, fail: 0 }
  );
}

function allEventsForTurn(node: TurnNode): ObservationEvent[] {
  return [
    ...node.events,
    ...node.children.flatMap((c) => allEventsForTurn(c)),
  ];
}

// ─── Formatting ───────────────────────────────────────────────────────────────

const RESET = "\x1b[0m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const CYAN = "\x1b[36m";

function fmt(n: number, unit: string): string {
  if (n === 0) return "";
  return `${n.toFixed(unit === "ms" ? 0 : 4)}${unit}`;
}

function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 8)}…` : id;
}

function statusBadge(events: ObservationEvent[]): string {
  const { fail } = okCount(events);
  return fail > 0 ? `${RED}✗${RESET}` : `${GREEN}✓${RESET}`;
}

function eventLine(event: ObservationEvent, prefix: string): string {
  const ok = event.ok ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`;
  const tool = event.tool ? ` ${CYAN}[${event.tool}]${RESET}` : "";
  const duration = event.duration_ms != null ? ` ${DIM}${fmt(event.duration_ms, "ms")}${RESET}` : "";
  const cost = event.cost_usd != null && event.cost_usd > 0 ? ` ${YELLOW}$${event.cost_usd.toFixed(6)}${RESET}` : "";
  return `${prefix}${ok} ${event.kind} ${BOLD}${event.name}${RESET}${tool}${duration}${cost}`;
}

function renderTurnTree(node: TurnNode, prefix: string, isLast: boolean): string {
  const connector = isLast ? "└─" : "├─";
  const childPrefix = isLast ? "  " : "│ ";
  const allEvs = allEventsForTurn(node);
  const badge = statusBadge(allEvs);
  const dur = totalDuration(allEvs);
  const cost = sumCost(allEvs);
  const durStr = dur > 0 ? ` ${DIM}${fmt(dur, "ms")} total${RESET}` : "";
  const costStr = cost > 0 ? ` ${YELLOW}$${cost.toFixed(6)}${RESET}` : "";

  let out = `${prefix}${connector} ${badge} turn ${BOLD}${shortId(node.turn_id)}${RESET}${durStr}${costStr}\n`;

  const evPrefix = `${prefix}${childPrefix}  `;
  for (let i = 0; i < node.events.length; i++) {
    out += eventLine(node.events[i]!, evPrefix) + "\n";
  }

  for (let i = 0; i < node.children.length; i++) {
    const childIsLast = i === node.children.length - 1;
    out += renderTurnTree(node.children[i]!, `${prefix}${childPrefix}`, childIsLast);
  }

  return out;
}

function renderTree(tree: TraceTree, sourcePath: string): string {
  const lines: string[] = [];
  lines.push(`${BOLD}Trace View${RESET} — ${DIM}${sourcePath}${RESET}`);
  lines.push(`${DIM}${tree.total_events} events · ${tree.traces.length} trace(s)${RESET}`);
  lines.push("");

  for (const trace of tree.traces) {
    const allTraceEvents = [
      ...trace.ungroupedEvents,
      ...trace.sessions.flatMap((s) => [
        ...s.ungroupedEvents,
        ...s.turns.flatMap((t) => allEventsForTurn(t)),
      ]),
    ];
    const badge = statusBadge(allTraceEvents);
    const dur = totalDuration(allTraceEvents);
    const cost = sumCost(allTraceEvents);
    const durStr = dur > 0 ? ` ${DIM}${fmt(dur, "ms")}${RESET}` : "";
    const costStr = cost > 0 ? ` ${YELLOW}$${cost.toFixed(4)}${RESET}` : "";

    lines.push(
      `${badge} ${BOLD}trace${RESET} ${shortId(trace.trace_id)}${durStr}${costStr}`
    );

    for (let si = 0; si < trace.sessions.length; si++) {
      const session = trace.sessions[si]!;
      const isLastSession = si === trace.sessions.length - 1 && trace.ungroupedEvents.length === 0;
      const sessionConnector = isLastSession ? "└─" : "├─";
      const sessionChildPrefix = isLastSession ? "  " : "│ ";

      const allSessEvents = [
        ...session.ungroupedEvents,
        ...session.turns.flatMap((t) => allEventsForTurn(t)),
      ];
      const sessBadge = statusBadge(allSessEvents);
      const sessDur = totalDuration(allSessEvents);
      const sessCost = sumCost(allSessEvents);
      const sessDurStr = sessDur > 0 ? ` ${DIM}${fmt(sessDur, "ms")}${RESET}` : "";
      const sessCostStr = sessCost > 0 ? ` ${YELLOW}$${sessCost.toFixed(6)}${RESET}` : "";

      lines.push(
        `  ${sessionConnector} ${sessBadge} session ${BOLD}${shortId(session.session_id)}${RESET}${sessDurStr}${sessCostStr}`
      );

      const turnPrefix = `  ${sessionChildPrefix}`;
      for (let ti = 0; ti < session.rootTurns.length; ti++) {
        const isLastTurn =
          ti === session.rootTurns.length - 1 && session.ungroupedEvents.length === 0;
        lines.push(renderTurnTree(session.rootTurns[ti]!, turnPrefix, isLastTurn).trimEnd());
      }

      for (let ui = 0; ui < session.ungroupedEvents.length; ui++) {
        const ev = session.ungroupedEvents[ui]!;
        lines.push(eventLine(ev, `${turnPrefix}  `));
      }
    }

    for (let ui = 0; ui < trace.ungroupedEvents.length; ui++) {
      const ev = trace.ungroupedEvents[ui]!;
      lines.push(eventLine(ev, "  "));
    }

    lines.push("");
  }

  if (tree.traces.length === 0) {
    lines.push(`${DIM}(no events)${RESET}`);
  }

  return lines.join("\n");
}

// ─── Machine-readable output ──────────────────────────────────────────────────

interface TraceJsonTurn {
  readonly turn_id: string;
  readonly parent_turn_id?: string;
  readonly ok: boolean;
  readonly duration_ms: number;
  readonly cost_usd: number;
  readonly events: number;
  readonly failures: number;
  readonly children: TraceJsonTurn[];
}

interface TraceJsonSession {
  readonly session_id: string;
  readonly ok: boolean;
  readonly duration_ms: number;
  readonly cost_usd: number;
  readonly events: number;
  readonly failures: number;
  readonly turns: TraceJsonTurn[];
}

interface TraceJsonTrace {
  readonly trace_id: string;
  readonly ok: boolean;
  readonly duration_ms: number;
  readonly cost_usd: number;
  readonly events: number;
  readonly failures: number;
  readonly sessions: TraceJsonSession[];
}

function turnToJson(node: TurnNode): TraceJsonTurn {
  const evs = allEventsForTurn(node);
  const { fail } = okCount(evs);
  return {
    turn_id: node.turn_id,
    ...(node.parent_turn_id ? { parent_turn_id: node.parent_turn_id } : {}),
    ok: fail === 0,
    duration_ms: totalDuration(evs),
    cost_usd: sumCost(evs),
    events: evs.length,
    failures: fail,
    children: node.children.map(turnToJson),
  };
}

function buildJson(tree: TraceTree) {
  return {
    total_events: tree.total_events,
    traces: tree.traces.map((trace) => {
      const allEvs = [
        ...trace.ungroupedEvents,
        ...trace.sessions.flatMap((s) => [
          ...s.ungroupedEvents,
          ...s.turns.flatMap((t) => allEventsForTurn(t)),
        ]),
      ];
      const { fail } = okCount(allEvs);
      return {
        trace_id: trace.trace_id,
        ok: fail === 0,
        duration_ms: totalDuration(allEvs),
        cost_usd: sumCost(allEvs),
        events: allEvs.length,
        failures: fail,
        sessions: trace.sessions.map((s) => {
          const sessEvs = [
            ...s.ungroupedEvents,
            ...s.turns.flatMap((t) => allEventsForTurn(t)),
          ];
          const { fail: sf } = okCount(sessEvs);
          return {
            session_id: s.session_id,
            ok: sf === 0,
            duration_ms: totalDuration(sessEvs),
            cost_usd: sumCost(sessEvs),
            events: sessEvs.length,
            failures: sf,
            turns: s.rootTurns.map(turnToJson),
          } satisfies TraceJsonSession;
        }),
      } satisfies TraceJsonTrace;
    }),
  };
}

// ─── Run ──────────────────────────────────────────────────────────────────────

const tree = buildTree(allEvents, filterTrace);

if (jsonMode) {
  console.log(JSON.stringify(buildJson(tree), null, 2));
} else {
  process.stdout.write(renderTree(tree, resolvedPath) + "\n");
}
