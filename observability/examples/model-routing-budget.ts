import { auditModelRoutingBudget, formatModelRoutingBudget } from "../src/index.js";
import type { ObservationEvent } from "../src/index.js";

const events: ObservationEvent[] = [
  {
    trace_id: "trace-route-1",
    session_id: "session-a",
    kind: "generation",
    name: "subagent.search.call",
    ok: true,
    at: "2026-08-21T12:00:00.000Z",
    cost_usd: 0.006,
    attributes: {
      agent_name: "web-searcher",
      agent_role: "search",
      model: "gpt-5-mini"
    }
  },
  {
    trace_id: "trace-route-1",
    session_id: "session-a",
    kind: "generation",
    name: "subagent.search.call",
    ok: true,
    at: "2026-08-21T12:00:03.000Z",
    cost_usd: 0.19,
    attributes: {
      agent_name: "web-searcher",
      agent_role: "search",
      model: "gpt-5.5"
    }
  },
  {
    trace_id: "trace-route-1",
    session_id: "session-a",
    kind: "generation",
    name: "orchestrator.call",
    ok: true,
    at: "2026-08-21T12:00:09.000Z",
    cost_usd: 0.28,
    attributes: {
      agent_name: "dispatcher",
      agent_role: "orchestrator",
      model: "gpt-5.5"
    }
  }
];

const report = auditModelRoutingBudget(events, {
  roleBudgets: [
    { role: "search", allowedModels: ["gpt-5-mini"], maxCostUsd: 0.05 },
    { role: "orchestrator", allowedModels: ["gpt-5.5"], maxCostUsd: 0.5 }
  ]
});

console.log(formatModelRoutingBudget(report, "subagent model allocation"));
