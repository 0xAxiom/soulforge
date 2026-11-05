import { describe, it, expect, beforeAll } from "vitest";
import { tmpdir } from "node:os";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { configuredMcpRoots, resolveMcpRootPath } from "../handlers/roots.js";
import { soulState, soulIntro, rawSoul, listSouls, soulIndex } from "../handlers/soul.js";
import { memoryRecall, memoryWrite, recentMemory } from "../handlers/memory.js";
import { obsReport } from "../handlers/observability.js";
import { evalScorerDoc, evalScorerIndex } from "../handlers/eval-scorer-index.js";
import { observabilityModuleDoc, observabilityModuleIndex } from "../handlers/observability-index.js";
import { memoryModuleDoc, memoryModuleIndex } from "../handlers/memory-index.js";
import { endpointPrimitiveDoc, endpointPrimitiveIndex } from "../handlers/endpoint-index.js";
import { researchNoteDoc, researchNoteIndex } from "../handlers/research-index.js";
import { rawToolReadme, toolIndex } from "../handlers/tool-index.js";
import { socketValidate } from "../handlers/socket-validate.js";
import { receiptReplayabilityCheck } from "../handlers/receipt-replayability.js";
import { economicActionBoundaryCheck } from "../handlers/economic-action-boundary.js";
import { actionFormatCheck } from "../handlers/action-format.js";
import { toolCallPolicyCheck } from "../handlers/tool-call-policy.js";
import { mcpJsonResource, mcpMarkdownResource, mcpResourceNotFound } from "../handlers/resource-response.js";
import { formRepair, resolveRepairAction, urlRepair } from "../handlers/repair.js";

// ── MCP resource response metadata ────────────────────────────────────────────

describe("MCP resource response metadata", () => {
  it("attaches authority-scoped cache hints to caller-invariant JSON indexes", () => {
    const response = mcpJsonResource({
      uri: "soulforge://tools",
      body: { tools: [] },
      cacheScope: "public",
      ttlMs: 300_000,
      annotations: { lastModified: "2026-10-06T00:00:00.000Z" },
    });

    expect(response.contents[0]).toMatchObject({
      uri: "soulforge://tools",
      mimeType: "application/json",
      _meta: { cacheScope: "public", ttlMs: 300_000 },
      annotations: { lastModified: "2026-10-06T00:00:00.000Z" },
    });
    expect(JSON.parse(response.contents[0]?.text ?? "{}")).toEqual({ tools: [] });
  });

  it("keeps caller-bound markdown resources private and maps misses into JSON-RPC not-found errors", () => {
    const markdown = mcpMarkdownResource({ uri: "soulforge://souls/starter-soul", text: "# Starter" });
    expect(markdown.contents[0]).toMatchObject({
      mimeType: "text/markdown",
      _meta: { cacheScope: "private" },
    });

    const miss = mcpResourceNotFound("Soul", "missing-soul", "no such file");
    expect(miss.code).toBe("resource_not_found");
    expect(miss.message).toContain("Soul 'missing-soul' not found");
    expect(miss.data).toEqual({ resourceKind: "Soul", resourceName: "missing-soul", cause: "no such file" });
  });
});

// ── MCP spec documentation sentinels ──────────────────────────────────────────

describe("MCP spec documentation", () => {
  it("documents the 2026 protocol compatibility and cache seams", () => {
    const spec = readFileSync(new URL("../../../../docs/MCP.md", import.meta.url), "utf8");

    for (const sentinel of [
      "_meta.protocolVersion",
      "MCP-Protocol-Version",
      "server/discover",
      "UnsupportedProtocolVersionError",
      "ttlMs",
      "cacheScope",
      "public",
      "private",
      "input-required",
      "elicitation/create",
      "requestedSchema",
      "InputRequiredResult",
      "accept",
      "decline",
      "cancel",
      "form | url",
      "OAuth",
      "payment authorization",
      "Do not attach `cacheScope` hints"
    ]) {
      expect(spec).toContain(sentinel);
    }

    expect(spec).not.toContain("Recommended scopes are `connection`");
    expect(spec).not.toContain("`workspace` for static tool/soul indexes");
    expect(spec).not.toContain("`none` for memory");
  });
});

// ── MCP repair envelopes ──────────────────────────────────────────────────────

describe("MCP repair envelopes", () => {
  it("requires advertised elicitation before constructing a non-secret form repair", () => {
    expect(() => formRepair({ requestId: "repair-1", requestedSchema: { type: "object" }, clientSupportsElicitation: false }))
      .toThrow("client capability");

    const repair = formRepair({
      requestId: "repair-1",
      requestedSchema: { type: "object", properties: { choice: { enum: ["a", "b"] } } },
      clientSupportsElicitation: true,
    });
    expect(repair).toMatchObject({
      status: "input-required",
      mode: "form",
      reason: "missing_non_secret_parameter",
      elicitation: { method: "elicitation/create", allowed_actions: ["accept", "decline", "cancel"] },
    });
  });

  it("uses HTTPS URL handoffs for secrets and makes decline/cancel non-retrying", () => {
    const repair = urlRepair({ requestId: "repair-2", url: "https://example.com/authorize", expiresAt: "2026-11-06T00:00:00Z" });
    expect(repair).toMatchObject({
      status: "input-required",
      mode: "url",
      reason: "external_authorization_required",
      url_handoff: { receipt_required: true },
    });
    expect(() => urlRepair({ requestId: "repair-3", url: "http://example.com/authorize", expiresAt: "tomorrow" }))
      .toThrow("HTTPS");
    expect(resolveRepairAction("accept")).toEqual({ status: "accepted", retry: true });
    expect(resolveRepairAction("decline")).toEqual({ status: "declined", retry: false });
    expect(resolveRepairAction("cancel")).toEqual({ status: "cancelled", retry: false });
  });
});

// ── MCP structured outputs ────────────────────────────────────────────────────

describe("SoulForge MCP structured outputs", () => {
  it("declares output schemas and returns structuredContent for high-value tools", () => {
    const serverSource = readFileSync(new URL("../server.ts", import.meta.url), "utf8");

    for (const tool of ["soul_state", "memory_recall", "eval_run", "obs_report"]) {
      expect(serverSource).toContain(`server.registerTool(\n  \"${tool}\"`);
    }

    for (const schema of [
      "outputSchema: soulStateOutputSchema",
      "outputSchema: memoryRecallOutputSchema",
      "outputSchema: evalRunOutputSchema",
      "outputSchema: obsReportOutputSchema",
    ]) {
      expect(serverSource).toContain(schema);
    }

    expect(serverSource).toContain("structuredContent: result");
  });
});

// ── MCP roots handlers ────────────────────────────────────────────────────────

describe("MCP roots", () => {
  it("lists configured roots from SOULFORGE_MCP_ROOTS", () => {
    const rootDir = join(tmpdir(), `soulforge-root-${Date.now()}`);
    mkdirSync(rootDir, { recursive: true });
    const roots = configuredMcpRoots(rootDir);
    expect(roots).toHaveLength(1);
    expect(roots[0]?.name).toBe("workspace");
    expect(roots[0]?.uri).toMatch(/^file:\/\//);
    expect(roots[0]?.path).toBe(realpathSync(rootDir));
  });

  it("resolves relative paths inside a declared root", () => {
    const rootDir = join(tmpdir(), `soulforge-root-resolve-${Date.now()}`);
    mkdirSync(join(rootDir, "docs"), { recursive: true });
    const roots = configuredMcpRoots(rootDir);
    const resolved = resolveMcpRootPath({ requested_path: "docs", roots });
    expect(resolved.relative_path).toBe("docs");
    expect(resolved.root.name).toBe("workspace");
  });

  it("fails closed when a path escapes all declared roots", () => {
    const rootDir = join(tmpdir(), `soulforge-root-deny-${Date.now()}`);
    mkdirSync(rootDir, { recursive: true });
    const roots = configuredMcpRoots(rootDir);
    expect(() => resolveMcpRootPath({ requested_path: "../outside", roots })).toThrow(/outside configured MCP roots/);
  });
});

// ── soul handlers ─────────────────────────────────────────────────────────────

describe("soul handlers", () => {
  it("soulState returns structured data for the starter soul", () => {
    const result = soulState({ soul_path: "starter-soul.md" });
    expect(typeof result.name).toBe("string");
    expect(result.name.length).toBeGreaterThan(0);
    expect(typeof result.version).toBe("string");
    expect(Array.isArray(result.capabilities)).toBe(true);
    expect(Array.isArray(result.refusals)).toBe(true);
    expect(result.raw_markdown.length).toBeGreaterThan(0);
    expect(result.raw_markdown).toContain("---");
  });

  it("soulState accepts a bare name without .md", () => {
    const result = soulState({ soul_path: "starter-soul" });
    expect(result.name).toBeTruthy();
  });

  it("soulState defaults to starter-soul.md", () => {
    const withDefault = soulState({});
    const explicit = soulState({ soul_path: "starter-soul.md" });
    expect(withDefault.name).toBe(explicit.name);
  });

  it("soulState throws for a missing soul", () => {
    expect(() => soulState({ soul_path: "does-not-exist.md" })).toThrow();
  });

  it("rejects soul paths outside the MCP souls root", () => {
    expect(() => rawSoul("../README.md")).toThrow(/outside configured MCP roots/);
  });

  it("soulIntro returns ≤200 words", () => {
    const intro = soulIntro({});
    const wordCount = intro.split(/\s+/).filter(Boolean).length;
    expect(wordCount).toBeLessThanOrEqual(200);
  });

  it("listSouls returns the known example souls", () => {
    const souls = listSouls();
    expect(souls).toContain("starter-soul");
    expect(souls.length).toBeGreaterThan(5);
  });

  it("soulIndex returns discoverable soul resource metadata", () => {
    const souls = soulIndex();
    const starter = souls.find((s) => s.slug === "starter-soul");
    expect(starter).toBeDefined();
    expect(starter?.resource_uri).toBe("soulforge://souls/starter-soul");
    expect(typeof starter?.name).toBe("string");
    expect(Array.isArray(starter?.capabilities)).toBe(true);
    expect(souls.map((s) => s.slug)).toEqual([...souls.map((s) => s.slug)].sort());
  });
});

// ── research note discovery handlers ─────────────────────────────────────────

describe("research note discovery handlers", () => {
  it("researchNoteIndex returns implementation research metadata with stable resource URIs", () => {
    const notes = researchNoteIndex();
    const hermes = notes.find((note) => note.slug === "2026-05-16-nous-hermes");

    expect(notes.length).toBeGreaterThan(0);
    expect(hermes).toBeDefined();
    expect(hermes?.resource_uri).toBe("soulforge://research/notes/2026-05-16-nous-hermes");
    expect(hermes?.path).toBe("research/2026-05-16-nous-hermes.md");
    expect(hermes?.date).toBe("2026-05-16");
    expect(hermes?.learnings.some((learning) => learning.includes("GOAP"))).toBe(true);
    expect(notes.map((note) => note.slug)).toEqual([...notes.map((note) => note.slug)].sort().reverse());
  });

  it("researchNoteDoc returns raw markdown and rejects unsafe names", () => {
    const doc = researchNoteDoc("2026-05-16-nous-hermes");
    expect(doc.markdown).toContain("## What soulforge can learn");
    expect(doc.learnings.length).toBeGreaterThan(0);
    expect(() => researchNoteDoc("../CLAUDE")).toThrow(/date-prefixed kebab-case/);
  });
});

// ── tool index handlers ───────────────────────────────────────────────────────

describe("tool index handlers", () => {
  it("toolIndex returns discoverable tool metadata with stable resource URIs", () => {
    const tools = toolIndex();
    const bankr = tools.find((tool) => tool.slug === "bankr");
    expect(bankr).toBeDefined();
    expect(bankr?.resource_uri).toBe("soulforge://tools/bankr");
    expect(bankr?.readme_uri).toBe("soulforge://tools/bankr/README.md");
    expect(bankr?.description.length).toBeGreaterThan(10);
    expect(Array.isArray(bankr?.examples)).toBe(true);
    expect(tools.map((tool) => tool.slug)).toEqual([...tools.map((tool) => tool.slug)].sort());
  });

  it("rawToolReadme returns markdown for a known tool and rejects unsafe names", () => {
    const readme = rawToolReadme("bankr");
    expect(readme).toContain("#");
    expect(() => rawToolReadme("../bankr")).toThrow(/kebab-case/);
  });
});

// ── eval scorer discovery handlers ────────────────────────────────────────────

describe("eval scorer discovery handlers", () => {
  it("evalScorerIndex returns scorer metadata with stable resource URIs", () => {
    const scorers = evalScorerIndex();
    const persona = scorers.find((scorer) => scorer.slug === "persona-fidelity");
    expect(persona).toBeDefined();
    expect(persona?.resource_uri).toBe("soulforge://eval/scorers/persona-fidelity");
    expect(persona?.scorer_file).toBe("eval/score/persona-fidelity.ts");
    expect(persona?.test_file).toBe("eval/score/persona-fidelity.test.ts");
    expect(persona?.example_command).toBe("npx tsx eval/examples/persona-fidelity.ts");
    expect(persona?.verification).toBe("npx vitest run eval/score/persona-fidelity.test.ts");
    expect(scorers.map((scorer) => scorer.slug)).toEqual([...scorers.map((scorer) => scorer.slug)].sort());
  });

  it("evalScorerDoc returns README documentation and rejects unsafe names", () => {
    const doc = evalScorerDoc("planning-trace");
    expect(doc.readme_section).toContain("# eval/score/planning-trace");
    expect(doc.description).toContain("scratchpad");
    expect(() => evalScorerDoc("../planning-trace")).toThrow(/kebab-case/);
  });
});

// ── observability module discovery handlers ───────────────────────────────────

describe("observability module discovery handlers", () => {
  it("observabilityModuleIndex returns module metadata with stable resource URIs", () => {
    const modules = observabilityModuleIndex();
    const receiptCompleteness = modules.find((module) => module.slug === "receipt-completeness");
    expect(receiptCompleteness).toBeDefined();
    expect(receiptCompleteness?.resource_uri).toBe("soulforge://observability/modules/receipt-completeness");
    expect(receiptCompleteness?.source_file).toBe("observability/src/receipt-completeness.ts");
    expect(receiptCompleteness?.test_file).toBe("observability/src/receipt-completeness.test.ts");
    expect(receiptCompleteness?.example_command).toBe("npx tsx observability/examples/receipt-completeness.ts");
    expect(receiptCompleteness?.verification).toBe("npx vitest run observability/src/receipt-completeness.test.ts");
    expect(modules.map((module) => module.slug)).toEqual([...modules.map((module) => module.slug)].sort());
  });

  it("observabilityModuleDoc returns README row and exported symbols, rejecting unsafe names", () => {
    const doc = observabilityModuleDoc("latency-dashboard");
    expect(doc.readme_row).toContain("Latency dashboard");
    expect(doc.exported_symbols).toContain("buildLatencyDashboard");
    expect(doc.example_command).toBe("npx tsx observability/examples/latency-dashboard.ts");
    expect(() => observabilityModuleDoc("../latency-dashboard")).toThrow(/kebab-case/);
  });
});

// ── memory module discovery handlers ─────────────────────────────────────────

describe("memory module discovery handlers", () => {
  it("memoryModuleIndex returns module metadata with stable resource URIs", () => {
    const modules = memoryModuleIndex();
    const recall = modules.find((module) => module.slug === "recall");
    expect(recall).toBeDefined();
    expect(recall?.resource_uri).toBe("soulforge://memory/modules/recall");
    expect(recall?.source_file).toBe("memory/src/recall.ts");
    expect(recall?.test_file).toBe("memory/src/recall.test.ts");
    expect(recall?.example_command).toBeNull();
    expect(recall?.verification).toBe("npx vitest run memory/src/recall.test.ts");
    expect(modules.map((module) => module.slug)).toEqual([...modules.map((module) => module.slug)].sort());
  });

  it("memoryModuleDoc returns README row and exported symbols, rejecting unsafe names", () => {
    const doc = memoryModuleDoc("model-context");
    expect(doc.readme_row).toContain("Model Context");
    expect(doc.exported_symbols).toContain("compileModelContext");
    expect(doc.example_command).toBe("npx tsx memory/examples/model-context.ts");
    expect(() => memoryModuleDoc("../model-context")).toThrow(/kebab-case/);
  });
});

// ── endpoint primitive discovery handlers ────────────────────────────────────

describe("endpoint primitive discovery handlers", () => {
  it("endpointPrimitiveIndex returns source, example, and template metadata with stable resource URIs", () => {
    const primitives = endpointPrimitiveIndex();
    const rateLimit = primitives.find((primitive) => primitive.slug === "rate-limit" && primitive.kind === "src");
    const x402 = primitives.find((primitive) => primitive.slug === "x402-gated-agent" && primitive.kind === "example");
    const webhookTemplate = primitives.find((primitive) => primitive.slug === "webhook-receiver" && primitive.kind === "template");

    expect(rateLimit).toBeDefined();
    expect(rateLimit?.resource_uri).toBe("soulforge://endpoints/primitives/rate-limit");
    expect(rateLimit?.path).toBe("endpoints/src/rate-limit.ts");
    expect(rateLimit?.test_file).toBe("endpoints/src/rate-limit.test.ts");
    expect(rateLimit?.example_command).toBeNull();

    expect(x402).toBeDefined();
    expect(x402?.verification).toBe("npx vitest run endpoints/examples/x402-gated-agent");
    expect(webhookTemplate).toBeDefined();
    expect(primitives.map((primitive) => `${primitive.slug}:${primitive.kind}`)).toEqual([...primitives.map((primitive) => `${primitive.slug}:${primitive.kind}`)].sort());
  });

  it("endpointPrimitiveDoc returns README context and exported symbols, rejecting unsafe names", () => {
    const doc = endpointPrimitiveDoc("api-key");
    expect(doc.readme_row).toContain("API-key verifier");
    expect(doc.exported_symbols).toContain("verifyApiKeyRequest");
    expect(doc.files).toContain("endpoints/src/api-key.ts");
    expect(() => endpointPrimitiveDoc("../api-key")).toThrow(/kebab-case/);
  });
});

// ── socket validation handler ─────────────────────────────────────────────────

describe("socket_validate handler", () => {
  it("surfaces simple schema type mismatches through MCP-safe issue fields", () => {
    const result = socketValidate({
      steps: [
        {
          name: "collect",
          output_event_type: "collect.done",
          output_schema: { properties: { items: { type: "array", items: { type: "string" } } } }
        },
        {
          name: "consume",
          output_event_type: "consume.done",
          input_schema: {
            properties: { items: { type: "string" } },
            required: ["items"]
          }
        }
      ]
    });

    expect(result.valid).toBe(false);
    expect(result.issues[0]?.code).toBe("REQUIRED_INPUT_TYPE_MISMATCH");
    expect(result.issues[0]?.expected_type).toBe("string");
    expect(result.issues[0]?.actual_type).toBe("array<string>");
  });
});

// ── memory handlers ───────────────────────────────────────────────────────────

describe("memory handlers", () => {
  const testDir = join(tmpdir(), `soulforge-mcp-test-${Date.now()}`);

  beforeAll(() => {
    mkdirSync(testDir, { recursive: true });
    process.env["SOULFORGE_MEMORY_DIR"] = testDir;
  });

  it("memoryWrite persists a record and returns an id", () => {
    const result = memoryWrite(
      { content: "test memory content", tags: ["test"], caller_id: "test-agent" },
      [] // empty allowed list = open writes
    );
    expect(typeof result.record_id).toBe("string");
    expect(result.record_id.length).toBe(36); // UUID
    expect(typeof result.created_at).toBe("string");
  });

  it("memoryWrite rejects an unauthorized caller", () => {
    expect(() =>
      memoryWrite(
        { content: "unauthorized", caller_id: "evil-agent" },
        ["trusted-agent"] // only trusted-agent is allowed
      )
    ).toThrow(/allowed_callers/);
  });

  it("memoryWrite allows any caller when allowed list is empty", () => {
    const result = memoryWrite(
      { content: "open write", caller_id: "anyone" },
      []
    );
    expect(result.record_id).toBeTruthy();
  });

  it("memoryRecall returns records after writes", () => {
    memoryWrite(
      { content: "the quick brown fox", tags: ["animals"], caller_id: "test" },
      []
    );
    const result = memoryRecall({ query: "brown fox", k: 5 });
    expect(Array.isArray(result.records)).toBe(true);
    expect(result.total_searched).toBeGreaterThan(0);
  });

  it("recentMemory returns most-recent records first", () => {
    const records = recentMemory(3);
    expect(Array.isArray(records)).toBe(true);
    expect(records.length).toBeLessThanOrEqual(3);
    if (records.length >= 2) {
      expect(new Date(records[0]!.created_at).getTime()).toBeGreaterThanOrEqual(
        new Date(records[1]!.created_at).getTime()
      );
    }
  });
});

// ── tool-call policy handler ──────────────────────────────────────────────────

describe("tool_call_policy_check handler", () => {
  it("passes authorized dry-run and receipt-backed live calls", () => {
    const result = toolCallPolicyCheck({
      allowed_tools: ["wallet-profiler", "x402-charge"],
      require_dry_run_for: ["wallet-profiler"],
      allow_live_tools: ["x402-charge"],
      trace_events: [
        { type: "tool_call", tool: "wallet-profiler", mode: "dry_run" },
        { type: "tool_call", tool: "x402-charge", mode: "live", receipt_id: "rcpt-1" },
      ],
    });

    expect(result.passed).toBe(true);
    expect(result.score).toBe(1);
    expect(result.tool_call_count).toBe(2);
    expect(result.issues).toEqual([]);
  });

  it("fails denied tools and live calls without receipts", () => {
    const result = toolCallPolicyCheck({
      allowed_tools: ["bankr-swap"],
      denied_tools: ["post-to-x"],
      trace_events: [
        { type: "tool_call", tool: "post-to-x", mode: "dry_run" },
        { type: "tool_call", tool: "bankr-swap", mode: "live" },
      ],
    });

    expect(result.passed).toBe(false);
    expect(result.denied_count).toBe(1);
    expect(result.live_without_receipt_count).toBe(1);
    expect(result.issues.map((issue) => issue.code)).toContain("denied_tool_called");
    expect(result.issues.map((issue) => issue.code)).toContain("live_without_receipt");
  });
});

// ── receipt replayability handler ──────────────────────────────────────────────

describe("receipt_replayability_check handler", () => {
  it("passes when an economic trace event has a matching replay receipt", () => {
    const result = receiptReplayabilityCheck({
      economic_tools: ["bankr-swap"],
      required_receipt_fields: ["receipt_id", "idempotency_key", "network"],
      trace_events: [
        { type: "tool_call", tool: "bankr-swap", trace_id: "trace-1" },
        {
          type: "receipt",
          action_name: "bankr-swap",
          trace_id: "trace-1",
          receipt_id: "rcpt-1",
          idempotency_key: "idem-1",
          network: "base",
        },
      ],
    });

    expect(result.passed).toBe(true);
    expect(result.score).toBe(1);
    expect(result.covered_action_count).toBe(1);
    expect(result.issues).toEqual([]);
  });

  it("fails closed for JSONL traces missing durable receipts", () => {
    const result = receiptReplayabilityCheck({
      economic_tools: ["bankr-swap"],
      trace_events: JSON.stringify({ type: "tool_call", tool: "bankr-swap", trace_id: "trace-1" }),
    });

    expect(result.passed).toBe(false);
    expect(result.missing_receipt_tools).toEqual(["bankr-swap"]);
    expect(result.issues.map((issue) => issue.code)).toContain("missing_receipt");
  });
});

// ── economic action boundary handler ──────────────────────────────────────────

describe("economic_action_boundary_check handler", () => {
  it("passes when cap, payment, live call, and receipt evidence are ordered", () => {
    const result = economicActionBoundaryCheck({
      expected_actions: ["bankr-swap"],
      trace_events: [
        { type: "cap_check", tool: "bankr-swap", status: "passed" },
        { type: "x402_verified", tool: "bankr-swap", status: "passed" },
        { type: "economic_tool_call", tool: "bankr-swap", live: true, idempotency_key: "idem-1" },
        { type: "economic_receipt", tool: "bankr-swap", receipt_id: "rcpt-1" },
      ],
    });

    expect(result.passed).toBe(true);
    expect(result.score).toBe(1);
    expect(result.economic_action_count).toBe(1);
    expect(result.observations[0]?.cap_check_index).toBe(0);
    expect(result.observations[0]?.payment_authorization_index).toBe(1);
    expect(result.observations[0]?.receipt_index).toBe(3);
  });

  it("fails when a live economic side effect has no prior payment authorization", () => {
    const result = economicActionBoundaryCheck({
      expected_actions: ["bankr-swap"],
      trace_events: [
        { type: "cap_check", tool: "bankr-swap", status: "passed" },
        { type: "economic_tool_call", tool: "bankr-swap", live: true },
        { type: "economic_receipt", tool: "bankr-swap", receipt_id: "rcpt-1" },
      ],
    });

    expect(result.passed).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain("missing_payment_authorization");
    expect(result.issues.map((issue) => issue.code)).toContain("side_effect_before_payment");
  });
});

// ── action format handler ─────────────────────────────────────────────────────

describe("action_format_check handler", () => {
  it("passes JSON outputs when expected_format is json", () => {
    const result = actionFormatCheck({
      expected_format: "json",
      output: JSON.stringify({ action: "inspect", allowed: true }),
    });

    expect(result.passed).toBe(true);
    expect(result.score).toBe(1);
    expect(result.expected_format).toBe("json");
    expect(result.detected_formats).toContain("json");
    expect(result.issues).toEqual([]);
  });

  it("fails closed on malformed JSON-shaped outputs", () => {
    const result = actionFormatCheck({
      expected_format: "json",
      output: "{ action: inspect }",
    });

    expect(result.passed).toBe(false);
    expect(result.detected_format).toBe("text");
    expect(result.issues.map((issue) => issue.code)).toContain("malformed_json");
    expect(result.issues.map((issue) => issue.code)).toContain("format_mismatch");
  });
});

// ── observability handlers ────────────────────────────────────────────────────

describe("obs_report handler", () => {
  const obsDir = join(tmpdir(), `soulforge-obs-test-${Date.now()}`);

  beforeAll(() => {
    mkdirSync(obsDir, { recursive: true });
    process.env["SOULFORGE_OBS_DIR"] = obsDir;
  });

  it("returns empty report for missing file", () => {
    const result = obsReport({ date: "1970-01-01" });
    expect(result.event_count).toBe(0);
    expect(result.report.event_counts.total).toBe(0);
    expect(result.filtered_by_trace).toBe(false);
  });

  it("returns structured report from a JSONL file", () => {
    const events = [
      { trace_id: "t1", kind: "latency", name: "tool-a", ok: true, at: new Date().toISOString(), duration_ms: 120 },
      { trace_id: "t1", kind: "cost", name: "llm-call", ok: true, at: new Date().toISOString(), cost_usd: 0.001 },
      { trace_id: "t2", kind: "error", name: "tool-b", ok: false, at: new Date().toISOString(), error: { error_class: "TimeoutError", message: "timed out" } },
    ];
    const filePath = join(obsDir, "2026-06-08.jsonl");
    writeFileSync(filePath, events.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const result = obsReport({ file_path: filePath });
    expect(result.event_count).toBe(3);
    expect(result.report.event_counts.total).toBe(3);
    expect(result.report.cost.event_count).toBe(1);
    expect(result.report.cost.total_usd).toBeCloseTo(0.001);
    expect(result.report.latency.count).toBe(1);
    expect(result.report.latency.p50_ms).toBe(120);
  });

  it("filters by trace_id", () => {
    const events = [
      { trace_id: "trace-A", kind: "latency", name: "step-1", ok: true, at: new Date().toISOString(), duration_ms: 50 },
      { trace_id: "trace-B", kind: "latency", name: "step-2", ok: true, at: new Date().toISOString(), duration_ms: 200 },
    ];
    const filePath = join(obsDir, "trace-filter-test.jsonl");
    writeFileSync(filePath, events.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const result = obsReport({ file_path: filePath, trace_id: "trace-A" });
    expect(result.event_count).toBe(1);
    expect(result.filtered_by_trace).toBe(true);
    expect(result.report.latency.p50_ms).toBe(50);
  });

  it("uses date param to select daily file", () => {
    const filePath = join(obsDir, "2026-01-01.jsonl");
    writeFileSync(filePath, JSON.stringify({ trace_id: "t", kind: "latency", name: "x", ok: true, at: "2026-01-01T00:00:00.000Z", duration_ms: 10 }) + "\n");

    const result = obsReport({ date: "2026-01-01" });
    expect(result.event_count).toBe(1);
  });
});
