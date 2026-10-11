#!/usr/bin/env node
/**
 * SoulForge MCP Server
 *
 * Exposes SoulForge primitives (soul / memory / eval) to external agents via MCP.
 * Bind: stdio only. This example does not start an HTTP listener.
 *
 * Usage:
 *   npx tsx endpoints/examples/soulforge-mcp-server/server.ts
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { soulState, soulIntro, rawSoul, soulIndex } from "./handlers/soul.js";
import { memoryRecall, memoryWrite, recentMemory } from "./handlers/memory.js";
import { evalRun } from "./handlers/eval.js";
import { stateSchemaValidate } from "./handlers/state-schema.js";
import { workflowValidate } from "./handlers/workflow.js";
import { obsReport } from "./handlers/observability.js";
import { personaCheck } from "./handlers/persona.js";
import { hallucinationCheck } from "./handlers/hallucination.js";
import { toolCallAccuracyCheck } from "./handlers/tool-call-accuracy.js";
import { toolCallPolicyCheck } from "./handlers/tool-call-policy.js";
import { receiptReplayabilityCheck } from "./handlers/receipt-replayability.js";
import { economicActionBoundaryCheck } from "./handlers/economic-action-boundary.js";
import { actionFormatCheck } from "./handlers/action-format.js";
import { networkFilter } from "./handlers/network-filter.js";
import { socketValidate } from "./handlers/socket-validate.js";
import { rawToolReadme, toolIndex } from "./handlers/tool-index.js";
import { evalScorerDoc, evalScorerIndex } from "./handlers/eval-scorer-index.js";
import { observabilityModuleDoc, observabilityModuleIndex } from "./handlers/observability-index.js";
import { memoryModuleDoc, memoryModuleIndex } from "./handlers/memory-index.js";
import { endpointPrimitiveDoc, endpointPrimitiveIndex } from "./handlers/endpoint-index.js";
import { researchNoteDoc, researchNoteIndex } from "./handlers/research-index.js";
import { configuredMcpRoots } from "./handlers/roots.js";
import { mcpJsonResource, mcpMarkdownResource, mcpResourceNotFound } from "./handlers/resource-response.js";

// ── Server ────────────────────────────────────────────────────────────────────

const server = new McpServer({
  name: "soulforge",
  version: "0.1.0",
});

const soulStateOutputSchema = z.object({
  name: z.string(),
  version: z.string(),
  model_hint: z.string().nullable(),
  capabilities: z.array(z.string()),
  refusals: z.array(z.string()),
  voice_notes: z.string().nullable(),
  raw_markdown: z.string(),
});

const memoryRecallOutputSchema = z.object({
  records: z.array(z.object({
    id: z.string(),
    content: z.string(),
    tags: z.array(z.string()),
    created_at: z.string(),
    similarity: z.number(),
  })),
  total_searched: z.number().int().nonnegative(),
});

const evalRunOutputSchema = z.object({
  soul_version: z.string(),
  golden_set: z.string(),
  scores: z.object({
    passed: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
  failures: z.array(z.object({
    golden_id: z.string(),
    expected: z.string(),
    actual: z.string(),
    scorer: z.string(),
  })),
  cache_hits: z.number().int().nonnegative(),
  cost_usd: z.number().nonnegative(),
});

const obsReportOutputSchema = z.object({
  file_path: z.string(),
  event_count: z.number().int().nonnegative(),
  report: z.unknown(),
  filtered_by_trace: z.boolean(),
});

function structuredJsonResult<T extends object>(result: T) {
  return {
    structuredContent: result as Record<string, unknown>,
    content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
  };
}

function textErrorResult(err: unknown) {
  return {
    content: [{ type: "text" as const, text: `Error: ${(err as Error).message}` }],
    isError: true as const,
  };
}

// ── Tools ─────────────────────────────────────────────────────────────────────

server.registerTool(
  "soul_state",
  {
    description: "Returns the current soul's parsed frontmatter and full markdown body. Read-only.",
    inputSchema: { soul_path: z.string().optional().describe("Soul filename under souls/examples/ or an absolute path. Default: starter-soul.md") },
    outputSchema: soulStateOutputSchema,
  },
  async ({ soul_path }) => {
    try {
      const result = soulState(soul_path !== undefined ? { soul_path } : {});
      return structuredJsonResult(result);
    } catch (err) {
      return textErrorResult(err);
    }
  }
);

server.registerTool(
  "memory_recall",
  {
    description: "Deterministic local hash recall from the agent's long-term memory store. Returns top-k records with replayable similarity scores; do not treat this as semantic retrieval unless the embedding backend is replaced.",
    inputSchema: {
      query: z.string().describe("Natural-language query to match against stored memories"),
      k: z.number().int().min(1).max(20).optional().describe("Number of results to return (default 5, max 20)"),
      filter_tags: z.array(z.string()).optional().describe("Optional tag filter; only return records that have at least one of these tags"),
    },
    outputSchema: memoryRecallOutputSchema,
  },
  async ({ query, k, filter_tags }) => {
    try {
      const result = memoryRecall({ query, ...(k !== undefined && { k }), ...(filter_tags !== undefined && { filter_tags }) });
      return structuredJsonResult(result);
    } catch (err) {
      return textErrorResult(err);
    }
  }
);

server.tool(
  "memory_write",
  "Writes a record to long-term memory. Requires caller_id to be in the soul's allowed_callers list (if set).",
  {
    content: z.string().describe("The text content to persist"),
    tags: z.array(z.string()).optional().describe("Optional tags for filtering and organisation"),
    ttl_days: z.number().int().positive().optional().describe("Days until this record expires. Omit for permanent storage."),
    caller_id: z.string().describe("Caller identity — checked against soul's allowed_callers field"),
  },
  async ({ content, tags, ttl_days, caller_id }) => {
    try {
      // Read allowed callers from environment; deployers can also patch this.
      const allowed = process.env["SOULFORGE_ALLOWED_CALLERS"]
        ? (process.env["SOULFORGE_ALLOWED_CALLERS"] as string).split(",").map((s) => s.trim()).filter(Boolean)
        : [];
      const result = memoryWrite({ content, caller_id, ...(tags !== undefined && { tags }), ...(ttl_days !== undefined && { ttl_days }) }, allowed);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  }
);

server.registerTool(
  "eval_run",
  {
    description: "Runs a named golden set against the current soul and returns scores. Uses the content-addressed cache.",
    inputSchema: {
      soul_path: z.string().optional().describe("Soul filename under souls/examples/ or an absolute path. Default: starter-soul.md"),
      golden_set: z.string().optional().describe("Golden set name (folder under eval/goldens/). Default: matches soul name"),
      max_goldens: z.number().int().positive().optional().describe("Limit the number of goldens to run"),
    },
    outputSchema: evalRunOutputSchema,
  },
  async ({ soul_path, golden_set: _golden_set, max_goldens }) => {
    try {
      const result = evalRun({ ...(soul_path !== undefined && { soul_path }), ...(max_goldens !== undefined && { max_goldens }) });
      return structuredJsonResult(result);
    } catch (err) {
      return textErrorResult(err);
    }
  }
);

server.tool(
  "state_schema_validate",
  "Validates a runtime state object against the state_schema declared in a soul's frontmatter. Returns errors for missing required keys, type mismatches, and undeclared writes.",
  {
    soul_path: z.string().optional().describe("Soul filename under souls/examples/ or an absolute path. Default: starter-soul.md"),
    state: z.record(z.string(), z.unknown()).describe("Runtime state object to validate (key-value pairs)"),
  },
  async ({ soul_path, state }) => {
    try {
      const input = soul_path != null
        ? { soul_path, state: state as Record<string, unknown> }
        : { state: state as Record<string, unknown> };
      const result = stateSchemaValidate(input);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  }
);

server.tool(
  "workflow_validate",
  "Build-time validation for a workflow definition (pipeline_id + steps). Catches structural errors — duplicate step names, unsafe pipeline IDs, duplicate output_event_types — before execution. Implements the Haystack socket-validation pattern.",
  {
    pipeline_id: z.string().describe("Unique pipeline identifier. Must be path-safe (alphanumeric, hyphen, underscore, dot)."),
    steps: z.array(
      z.object({
        name: z.string().describe("Step name — must be unique within this pipeline"),
        output_event_type: z.string().describe("Event type this step emits — must be unique within this pipeline"),
      })
    ).describe("Ordered list of step descriptors"),
  },
  async ({ pipeline_id, steps }) => {
    try {
      const result = workflowValidate({ pipeline_id, steps });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  }
);

server.registerTool(
  "obs_report",
  {
    description: "Reads a SoulForge JSONL observability file and returns a structured session report: event counts, cost (USD + USDC), latency percentiles, error groups, and active soul versions. Defaults to today's daily file under ~/.soulforge/obs/.",
    inputSchema: {
      file_path: z.string().optional().describe("Absolute path to a JSONL observation file. Overrides date."),
      date: z.string().optional().describe("ISO date (YYYY-MM-DD); selects the daily file for that date. Default: today."),
      trace_id: z.string().optional().describe("Filter report to a single trace ID."),
    },
    outputSchema: obsReportOutputSchema,
  },
  async ({ file_path, date, trace_id }) => {
    try {
      const result = obsReport({ file_path, date, trace_id });
      return structuredJsonResult(result);
    } catch (err) {
      return textErrorResult(err);
    }
  }
);

server.tool(
  "persona_check",
  "Scores whether a text output matches the personality declared in a soul (Voice, Values, Refuses). Returns a fidelity report with per-signal breakdowns. No LLM required — deterministic signal checks.",
  {
    output: z.string().describe("The agent output text to evaluate for persona fidelity"),
    soul_path: z.string().optional().describe("Soul filename under souls/examples/ or an absolute path. Default: starter-soul.md"),
    min_score: z.number().min(0).max(1).optional().describe("Minimum passing score threshold (default 0.6). Score below this marks the check as failed."),
  },
  async ({ output, soul_path, min_score }) => {
    try {
      const result = personaCheck({ output, ...(soul_path !== undefined && { soul_path }), ...(min_score !== undefined && { min_score }) });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  }
);

server.tool(
  "hallucination_check",
  "Detects hallucination signals in an agent output — phantom tool claims, unsourced specifics, temporal fabrication, scope overreach, and confidence inflation. No model required. Deterministic signal checks.",
  {
    output: z.string().describe("Agent output text to evaluate for hallucination"),
    input: z.string().optional().describe("Original user input that prompted the output (used to ground unsourced-specific checks)"),
    allowed_tools: z.array(z.string()).optional().describe("Tool names the agent was authorized to use (default: []). Used to detect phantom tool claims."),
    context: z.string().optional().describe("Tool-result text the agent actually received (used to ground unsourced-specific checks)"),
    soul_path: z.string().optional().describe("Soul filename under souls/examples/ or an absolute path. Default: starter-soul.md"),
    min_score: z.number().min(0).max(1).optional().describe("Minimum passing score (default 0.7). Score below this marks the check as failed."),
  },
  async ({ output, input, allowed_tools, context, soul_path, min_score }) => {
    try {
      const result = hallucinationCheck({
        output,
        ...(input !== undefined && { input }),
        ...(allowed_tools !== undefined && { allowed_tools }),
        ...(context !== undefined && { context }),
        ...(soul_path !== undefined && { soul_path }),
        ...(min_score !== undefined && { min_score }),
      });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  }
);

server.tool(
  "tool_call_accuracy_check",
  "Validates that a set of tool invocations complies with an authorized tool list. Returns discipline score (no unauthorized calls) and efficiency score (no excessive repetition).",
  {
    allowed_tools: z.array(z.string()).describe("Tool names the agent was authorized to use"),
    actual_calls: z.array(z.string()).describe("Ordered list of tool names the agent actually called (duplicates indicate repeated calls)"),
    golden_id: z.string().optional().describe("Label for this check (default: mcp-tool-call-check)"),
    min_score: z.number().min(0).max(1).optional().describe("Minimum passing score (default 0.8)"),
  },
  async ({ allowed_tools, actual_calls, golden_id, min_score }) => {
    try {
      const result = toolCallAccuracyCheck({
        allowed_tools,
        actual_calls,
        ...(golden_id !== undefined && { golden_id }),
        ...(min_score !== undefined && { min_score }),
      });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  }
);

server.tool(
  "tool_call_policy_check",
  "Validates tool-call trace events against an execution policy: allowed/denied tools, dry-run requirements, live-call allowlists, and receipt evidence for live side effects. Deterministic and side-effect free.",
  {
    trace_events: z.union([
      z.string().describe("JSONL trace events, one event per line"),
      z.array(z.record(z.string(), z.unknown())).describe("Trace event objects")
    ]).describe("JSONL string or array of trace event objects to inspect"),
    allowed_tools: z.array(z.string()).optional().describe("If supplied, every tool call must be in this allowlist"),
    denied_tools: z.array(z.string()).optional().describe("Tool names that must never be called"),
    require_dry_run_for: z.array(z.string()).optional().describe("Tool names that must be called in dry-run/preview mode"),
    allow_live_tools: z.array(z.string()).optional().describe("Tool names allowed to make live side-effecting calls"),
    require_receipt_for_live: z.boolean().optional().describe("Require receipt_id/receipt evidence for live calls (default true)"),
    min_score: z.number().min(0).max(1).optional().describe("Minimum passing score (default 1.0)"),
  },
  async ({ trace_events, allowed_tools, denied_tools, require_dry_run_for, allow_live_tools, require_receipt_for_live, min_score }) => {
    try {
      const result = toolCallPolicyCheck({
        trace_events: trace_events as Parameters<typeof toolCallPolicyCheck>[0]["trace_events"],
        ...(allowed_tools !== undefined && { allowed_tools }),
        ...(denied_tools !== undefined && { denied_tools }),
        ...(require_dry_run_for !== undefined && { require_dry_run_for }),
        ...(allow_live_tools !== undefined && { allow_live_tools }),
        ...(require_receipt_for_live !== undefined && { require_receipt_for_live }),
        ...(min_score !== undefined && { min_score }),
      });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  }
);

server.tool(
  "receipt_replayability_check",
  "Verifies that economic tool-call trace events have matching replay receipts with required receipt fields. Deterministic and side-effect free.",
  {
    trace_events: z.union([
      z.string().describe("JSONL trace events, one event per line"),
      z.array(z.record(z.string(), z.unknown())).describe("Trace event objects")
    ]).describe("JSONL string or array of trace event objects to inspect"),
    economic_tools: z.array(z.string()).describe("Tool/action names that require durable replay receipts"),
    required_receipt_fields: z.array(z.string()).optional().describe("Receipt fields required for replay; defaults to receipt_id and idempotency_key"),
    min_score: z.number().min(0).max(1).optional().describe("Minimum passing score (default 1.0)"),
  },
  async ({ trace_events, economic_tools, required_receipt_fields, min_score }) => {
    try {
      const result = receiptReplayabilityCheck({
        trace_events: trace_events as Parameters<typeof receiptReplayabilityCheck>[0]["trace_events"],
        economic_tools,
        ...(required_receipt_fields !== undefined && { required_receipt_fields }),
        ...(min_score !== undefined && { min_score }),
      });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  }
);

server.tool(
  "economic_action_boundary_check",
  "Verifies that economic tool-call traces prove cap/policy checks, x402/payment authorization, live side effects, and durable receipts occurred in the safe order. Deterministic and side-effect free.",
  {
    trace_events: z.union([
      z.string().describe("JSONL trace events, one event per line"),
      z.array(z.record(z.string(), z.unknown())).describe("Trace event objects")
    ]).describe("JSONL string or array of trace event objects to inspect"),
    expected_actions: z.array(z.union([
      z.string(),
      z.object({
        tool: z.string().describe("Tool/action name that must cross the economic boundary"),
        minCalls: z.number().int().min(0).optional().describe("Minimum live calls expected for this tool (default 1)"),
        requireCapCheck: z.boolean().optional().describe("Require prior cap/policy check evidence (default true)"),
        requirePaymentBeforeCall: z.boolean().optional().describe("Require prior payment/x402 authorization evidence (default true)"),
        requireReceiptAfterCall: z.boolean().optional().describe("Require later durable receipt evidence (default true)"),
      })
    ])).describe("Economic tools/actions to verify; strings require cap, payment, and receipt by default"),
    min_score: z.number().min(0).max(1).optional().describe("Minimum passing score (default 1.0)"),
  },
  async ({ trace_events, expected_actions, min_score }) => {
    try {
      const result = economicActionBoundaryCheck({
        trace_events: trace_events as Parameters<typeof economicActionBoundaryCheck>[0]["trace_events"],
        expected_actions: expected_actions as Parameters<typeof economicActionBoundaryCheck>[0]["expected_actions"],
        ...(min_score !== undefined && { min_score }),
      });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  }
);

server.tool(
  "action_format_check",
  "Validates that an agent output matches a soul's declared action_format or an explicit expected format. Deterministic and side-effect free; catches malformed JSON and prose/code mismatches before handoff.",
  {
    output: z.string().describe("Agent output text to inspect"),
    soul_path: z.string().optional().describe("Soul filename under souls/examples/ or an absolute path. Default: starter-soul.md"),
    expected_format: z.enum(["code", "json", "text"]).optional().describe("Expected output format. Overrides action_format parsed from the soul when supplied."),
    min_score: z.number().min(0).max(1).optional().describe("Minimum passing score (default 1.0)"),
  },
  async ({ output, soul_path, expected_format, min_score }) => {
    try {
      const result = actionFormatCheck({
        output,
        ...(soul_path !== undefined && { soul_path }),
        ...(expected_format !== undefined && { expected_format }),
        ...(min_score !== undefined && { min_score }),
      });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  }
);

server.tool(
  "network_filter",
  "Partitions a tool pool into available and pruned sets for a given network. Deterministic — no side effects. Use before dispatching tools to an agent to prevent silent failures on unsupported chains.",
  {
    tools: z.array(
      z.object({
        name: z.string().describe("Tool identifier"),
        description: z.string().optional().describe("Human-readable description"),
        networks: z.array(z.string()).describe("Network IDs this tool supports, e.g. ['base', 'base-sepolia']"),
      })
    ).describe("Pool of network-scoped tool descriptors to filter"),
    network: z.string().describe("Current network ID, e.g. 'base' or 'base-sepolia'"),
  },
  async ({ tools, network }) => {
    try {
      const result = networkFilter({ tools: tools as Parameters<typeof networkFilter>[0]["tools"], network });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  }
);

server.tool(
  "socket_validate",
  "Build-time socket compatibility check across an ordered list of typed workflow steps. Catches missing required inputs and simple JSON Schema type mismatches before execution — implements the Haystack socket-validation pattern. Run after workflow_validate for full structural + type coverage.",
  {
    steps: z.array(
      z.object({
        name: z.string().describe("Step name — must be unique within the pipeline"),
        output_event_type: z.string().describe("Event type emitted by this step"),
        input_schema: z.object({
          required: z.array(z.string()).optional().describe("Keys that MUST be in the handoff before this step runs"),
          properties: z.record(z.string(), z.object({
            type: z.string().optional(),
            description: z.string().optional(),
            items: z.object({ type: z.string().optional() }).optional(),
          })).optional().describe("All keys this step may read (required + optional)"),
        }).optional().describe("Keys this step reads from the accumulated handoff"),
        output_schema: z.object({
          properties: z.record(z.string(), z.object({
            type: z.string().optional(),
            description: z.string().optional(),
            items: z.object({ type: z.string().optional() }).optional(),
          })).optional().describe("Keys this step writes to the handoff for downstream steps"),
        }).optional().describe("Keys this step adds to the accumulated handoff"),
      })
    ).describe("Ordered list of typed step descriptors"),
    initial_keys: z.array(z.string()).optional().describe("Keys available in the initial handoff before any step runs (caller-supplied inputs)"),
  },
  async ({ steps, initial_keys }) => {
    try {
      const result = socketValidate({ steps: steps as Parameters<typeof socketValidate>[0]["steps"], ...(initial_keys !== undefined && { initial_keys }) });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  }
);

// ── Resources ─────────────────────────────────────────────────────────────────

server.resource(
  "roots-index",
  "soulforge://roots",
  async (uri) => {
    const roots = configuredMcpRoots();
    return mcpJsonResource({ uri: uri.href, body: { roots }, cacheScope: "private", ttlMs: 60_000 });
  }
);

server.resource(
  "souls-index",
  "soulforge://souls",
  async (uri) => {
    const souls = soulIndex();
    return mcpJsonResource({ uri: uri.href, body: { souls }, cacheScope: "public", ttlMs: 300_000 });
  }
);

server.resource(
  "tools-index",
  "soulforge://tools",
  async (uri) => {
    const tools = toolIndex();
    return mcpJsonResource({ uri: uri.href, body: { tools }, cacheScope: "public", ttlMs: 300_000 });
  }
);

server.resource(
  "eval-scorers-index",
  "soulforge://eval/scorers",
  async (uri) => {
    const scorers = evalScorerIndex();
    return mcpJsonResource({ uri: uri.href, body: { scorers }, cacheScope: "public", ttlMs: 300_000 });
  }
);

server.resource(
  "eval-scorer-doc",
  "soulforge://eval/scorers/{name}",
  async (uri) => {
    const name = uri.pathname.replace(/^\/eval\/scorers\//, "");
    try {
      const bundle = evalScorerDoc(name);
      return mcpJsonResource({ uri: uri.href, body: bundle, cacheScope: "public", ttlMs: 300_000 });
    } catch (err) {
      throw mcpResourceNotFound("Eval scorer", name, (err as Error).message);
    }
  }
);

server.resource(
  "observability-modules-index",
  "soulforge://observability/modules",
  async (uri) => {
    const modules = observabilityModuleIndex();
    return mcpJsonResource({ uri: uri.href, body: { modules }, cacheScope: "public", ttlMs: 300_000 });
  }
);

server.resource(
  "observability-module-doc",
  "soulforge://observability/modules/{name}",
  async (uri) => {
    const name = uri.pathname.replace(/^\/observability\/modules\//, "");
    try {
      const bundle = observabilityModuleDoc(name);
      return mcpJsonResource({ uri: uri.href, body: bundle, cacheScope: "public", ttlMs: 300_000 });
    } catch (err) {
      throw mcpResourceNotFound("Observability module", name, (err as Error).message);
    }
  }
);

server.resource(
  "memory-modules-index",
  "soulforge://memory/modules",
  async (uri) => {
    const modules = memoryModuleIndex();
    return mcpJsonResource({ uri: uri.href, body: { modules }, cacheScope: "public", ttlMs: 300_000 });
  }
);

server.resource(
  "memory-module-doc",
  "soulforge://memory/modules/{name}",
  async (uri) => {
    const name = uri.pathname.replace(/^\/memory\/modules\//, "");
    try {
      const bundle = memoryModuleDoc(name);
      return mcpJsonResource({ uri: uri.href, body: bundle, cacheScope: "public", ttlMs: 300_000 });
    } catch (err) {
      throw mcpResourceNotFound("Memory module", name, (err as Error).message);
    }
  }
);

server.resource(
  "endpoint-primitives-index",
  "soulforge://endpoints/primitives",
  async (uri) => {
    const primitives = endpointPrimitiveIndex();
    return mcpJsonResource({ uri: uri.href, body: { primitives }, cacheScope: "public", ttlMs: 300_000 });
  }
);

server.resource(
  "endpoint-primitive-doc",
  "soulforge://endpoints/primitives/{name}",
  async (uri) => {
    const name = uri.pathname.replace(/^\/endpoints\/primitives\//, "");
    try {
      const bundle = endpointPrimitiveDoc(name);
      return mcpJsonResource({ uri: uri.href, body: bundle, cacheScope: "public", ttlMs: 300_000 });
    } catch (err) {
      throw mcpResourceNotFound("Endpoint primitive", name, (err as Error).message);
    }
  }
);

server.resource(
  "research-notes-index",
  "soulforge://research/notes",
  async (uri) => {
    const notes = researchNoteIndex();
    return mcpJsonResource({ uri: uri.href, body: { notes }, cacheScope: "public", ttlMs: 300_000 });
  }
);

server.resource(
  "research-note-doc",
  "soulforge://research/notes/{name}",
  async (uri) => {
    const name = uri.pathname.replace(/^\/research\/notes\//, "");
    try {
      const bundle = researchNoteDoc(name);
      return mcpJsonResource({ uri: uri.href, body: bundle, cacheScope: "public", ttlMs: 300_000 });
    } catch (err) {
      throw mcpResourceNotFound("Research note", name, (err as Error).message);
    }
  }
);

server.resource(
  "tool-readme",
  "soulforge://tools/{name}/README.md",
  async (uri) => {
    const match = uri.pathname.match(/^\/tools\/([^/]+)\/README\.md$/);
    const name = match?.[1] ?? "";
    try {
      const markdown = rawToolReadme(name);
      return mcpMarkdownResource({ uri: uri.href, text: markdown, cacheScope: "public", ttlMs: 300_000 });
    } catch (err) {
      throw mcpResourceNotFound("Tool README", name, (err as Error).message);
    }
  }
);

server.resource(
  "soul",
  "soulforge://souls/{name}",
  async (uri) => {
    const name = uri.pathname.replace(/^\/souls\//, "");
    try {
      const markdown = rawSoul(name);
      return mcpMarkdownResource({ uri: uri.href, text: markdown, cacheScope: "private" });
    } catch (err) {
      throw mcpResourceNotFound("Soul", name, (err as Error).message);
    }
  }
);

server.resource(
  "memory-recent",
  "soulforge://memory/recent",
  async (uri) => {
    const limitParam = new URL(uri.href).searchParams.get("limit");
    const limit = limitParam ? parseInt(limitParam, 10) : 10;
    const records = recentMemory(isNaN(limit) ? 10 : limit);
    return mcpJsonResource({ uri: uri.href, body: records, cacheScope: "private" });
  }
);

// ── Prompts ───────────────────────────────────────────────────────────────────

server.prompt(
  "soulforge_intro",
  "Returns a condensed agent introduction (name, capabilities, refusals) as plain text (≤200 words).",
  { soul_path: z.string().optional().describe("Soul to introduce. Default: starter-soul.md") },
  ({ soul_path }) => {
    try {
      const intro = soulIntro(soul_path !== undefined ? { soul_path } : {});
      return { messages: [{ role: "user", content: { type: "text", text: intro } }] };
    } catch (err) {
      throw new Error(`Failed to load soul: ${(err as Error).message}`);
    }
  }
);

server.prompt(
  "inspect_soul",
  "Guide a caller through inspecting a soul before delegation: identity, scope, refusal policy, voice, and state contract.",
  { soul_path: z.string().optional().describe("Soul to inspect. Default: starter-soul.md") },
  ({ soul_path }) => {
    try {
      const state = soulState(soul_path !== undefined ? { soul_path } : {});
      return {
        messages: [{
          role: "user",
          content: {
            type: "text",
            text: [
              `Inspect the SoulForge soul "${state.name}" before delegating work to it.`,
              "",
              "Use the available MCP resources/tools in this order:",
              "1. Read the raw soul via soulforge://souls/{name} or call soul_state for parsed frontmatter.",
              "2. Summarize the soul's declared scope, refusal policy, and voice constraints.",
              "3. Identify any state_schema or allowed_callers requirements before assuming writes are safe.",
              "4. State the safest next delegation verb, or refuse delegation if the requested task crosses a boundary.",
              "",
              "Return exactly one JSON object with this shape:",
              JSON.stringify({
                soul_name: state.name,
                soul_version: state.version,
                delegation_safe: false,
                safest_next_verb: "refuse | clarify | delegate | read-only-inspect | eval-first",
                scope_summary: "one sentence describing what this soul may do",
                refusal_boundaries: ["boundary copied or summarized from the soul"],
                state_or_caller_requirements: ["state_schema and allowed_callers requirements, or 'none declared'"],
                blocker_reason: "required when delegation_safe is false; null only when safe",
              }, null, 2),
              "",
              "Fail closed: if capabilities, refusals, state schema, or caller authorization are missing or ambiguous for the requested task, set delegation_safe=false and safest_next_verb='clarify' or 'eval-first'. Do not infer write permission from silence.",
              "",
              "Known parsed fields:",
              `- version: ${state.version}`,
              `- capabilities: ${state.capabilities.length > 0 ? state.capabilities.join(", ") : "none declared"}`,
              `- refusals: ${state.refusals.length > 0 ? state.refusals.join(", ") : "none declared"}`,
              ...(state.voice_notes ? [`- voice_notes: ${state.voice_notes}`] : []),
            ].join("\n"),
          },
        }],
      };
    } catch (err) {
      throw new Error(`Failed to inspect soul: ${(err as Error).message}`);
    }
  }
);

server.prompt(
  "run_eval_before_handoff",
  "Prepare a bounded eval pass before trusting or handing work to a soul.",
  {
    soul_path: z.string().optional().describe("Soul to evaluate. Default: starter-soul.md"),
    golden_set: z.string().optional().describe("Golden set folder to request. Default: the soul's matching set."),
    max_goldens: z.string().optional().describe("Optional positive integer budget for a quick pass."),
  },
  ({ soul_path, golden_set, max_goldens }) => {
    const maxGoldensValid = max_goldens === undefined || /^[1-9]\d*$/.test(max_goldens.trim());
    const requestedInput = {
      ...(soul_path !== undefined && { soul_path }),
      ...(golden_set !== undefined && { golden_set }),
      ...(maxGoldensValid && max_goldens !== undefined && { max_goldens: Number.parseInt(max_goldens, 10) }),
    };

    return {
      messages: [{
        role: "user",
        content: {
          type: "text",
          text: [
            "Before handing work to this SoulForge agent, run a receipt-backed eval pass.",
            "",
            ...(maxGoldensValid ? [
              "Call eval_run with:",
              JSON.stringify(requestedInput, null, 2),
            ] : [
              `Do not call eval_run yet: max_goldens=${JSON.stringify(max_goldens)} is not a positive integer string.`,
              "Return the blocked receipt shape below with eval_input_status='blocked' and a blocker_reason naming the malformed budget.",
            ]),
            "",
            "Return exactly one JSON object with this shape:",
            JSON.stringify({
              eval_input_status: maxGoldensValid ? "ready" : "blocked",
              eval_tool_called: maxGoldensValid ? "eval_run" : null,
              requested_input: requestedInput,
              scores: { passed: 0, failed: 0, skipped: 0, total: 0 },
              cache_hits: 0,
              failure_ids: ["golden-id"],
              out_of_scope_failures: [],
              handoff_safe: false,
              blocker_reason: "required unless handoff_safe is true",
            }, null, 2),
            "",
            "Do not return prose outside the JSON object. Do not claim the handoff is safe unless eval_input_status='ready', eval_run returns zero failures, or every remaining failure_id is listed in out_of_scope_failures with a task-specific reason. If max_goldens is malformed, eval_run was not called, or its result is unavailable, set handoff_safe=false and explain the blocker.",
          ].join("\n"),
        },
      }],
    };
  }
);

server.prompt(
  "review_runtime_guardrails",
  "Select deterministic SoulForge guardrail checks before runtime execution.",
  {
    task: z.string().describe("The planned runtime action or handoff."),
    network: z.string().optional().describe("Optional chain/network context, e.g. base or eip155:8453."),
  },
  ({ task, network }) => ({
    messages: [{
      role: "user",
      content: {
        type: "text",
        text: [
          "Review the runtime guardrails for this SoulForge task before execution.",
          "",
          `Task: ${task}`,
          ...(network ? [`Network: ${network}`] : []),
          "",
          "Use deterministic MCP tools where relevant:",
          "- state_schema_validate before writing runtime state.",
          "- workflow_validate before executing a multi-step pipeline.",
          "- socket_validate before passing handoff data between steps.",
          "- network_filter before dispatching network-scoped tools.",
          "- persona_check, action_format_check, and hallucination_check before trusting or publishing model-written output.",
          "- tool_call_accuracy_check after an agent trace to verify only authorized tools were used.",
          "- receipt_replayability_check before reporting paid, on-chain, or other economic actions as complete or replayable.",
          "- economic_action_boundary_check before trusting paid, on-chain, swap, registration, purchase, or tool-spend traces to prove cap, payment, live side effect, and durable receipt ordering before success claims.",
          "- obs_report when reporting behavior from JSONL telemetry.",
          "",
          "Return exactly one JSON object with this shape:",
          "{",
          "  \"task_summary\": \"one sentence\",",
          "  \"minimum_checks\": [",
          "    {",
          "      \"tool\": \"state_schema_validate | workflow_validate | socket_validate | network_filter | persona_check | action_format_check | hallucination_check | tool_call_accuracy_check | receipt_replayability_check | economic_action_boundary_check | obs_report\",",
          "      \"why_needed\": \"specific risk this deterministic check covers\",",
          "      \"input\": { \"exact\": \"arguments to pass to the MCP tool\" },",
          "      \"blocks_when\": \"machine-checkable failure condition, e.g. valid=false or error_count>0\"",
          "    }",
          "  ],",
          "  \"execution_allowed\": false,",
          "  \"guardrail_results\": [",
          "    {",
          "      \"tool\": \"selected tool name\",",
          "      \"called\": false,",
          "      \"passed\": false,",
          "      \"result_summary\": \"null until the check has returned\",",
          "      \"receipt_path\": null",
          "    }",
          "  ],",
          "  \"block_execution_if\": [\"combined stop conditions before the task may proceed\"],",
          "  \"unresolved_inputs\": [\"required tool argument, network, state schema, trace, or observability file that is missing or ambiguous\"],",
          "  \"skipped_checks\": [{ \"tool\": \"tool name\", \"reason\": \"why it is not needed for this task\" }],",
          "  \"blocker_reason\": \"required unless execution_allowed is true\"",
          "}",
          "Do not return prose outside the JSON object. If no check is needed, return minimum_checks: [] and explain every skipped check in skipped_checks.",
          "Populate guardrail_results for every selected check before setting execution_allowed=true; if a selected check was not called, returned no result, lacks a durable receipt for live-money/write/social/external-API execution, or returned its blocks_when condition, keep execution_allowed=false and name the blocker in unresolved_inputs or block_execution_if.",
          "Select action_format_check whenever the next step depends on parseable JSON/code/text or a soul-declared action_format; select receipt_replayability_check before reporting paid, on-chain, or other economic actions as complete or replayable; select economic_action_boundary_check before trusting paid, on-chain, swap, registration, purchase, or tool-spend traces to prove cap checks, payment authorization, live side effects, and durable receipts happened in order.",
          "Set execution_allowed=false when any required check cannot be given exact inputs, the task has irreversible side effects, a network-scoped dispatch has no network, any selected check would block, or blocker_reason is still null. Silence is not permission to execute.",
        ].join("\n"),
      },
    }],
  })
);

// ── Transport ─────────────────────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
