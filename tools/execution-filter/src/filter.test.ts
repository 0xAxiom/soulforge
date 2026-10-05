import { readFileSync } from "node:fs";
import { describe, expect, it, beforeEach } from "vitest";
import { ExecutionFilter, compileFilterConfigFromSoulFrontmatter, formatFilterConfigCompilation } from "./index.js";
import { DEFAULT_PII_PATTERNS, checkDomainAllowlist, checkPiiPatterns, checkRateLimit, checkSpendingCap } from "./checks.js";
import { MemoryObservabilitySink } from "../../../observability/src/jsonl.js";
import { extractToolCallsFromTrace } from "../../../eval/score/tool-call-accuracy.js";

// ─── Unit: individual checks ──────────────────────────────────────────────────

describe("checkSpendingCap", () => {
  it("allows call within cap", () => {
    const r = checkSpendingCap(0.01, 0.04, 0.10);
    expect(r.allowed).toBe(true);
    expect(r.capRemainingUsd).toBeCloseTo(0.06);
  });

  it("blocks when estimated cost would exceed cap", () => {
    const r = checkSpendingCap(0.05, 0.08, 0.10);
    expect(r.allowed).toBe(false);
  });

  it("blocks when already at cap", () => {
    expect(checkSpendingCap(0.01, 0.10, 0.10).allowed).toBe(false);
  });
});

describe("checkDomainAllowlist", () => {
  const allowlist = ["api.example.com", "safe.org"];

  it("allows exact domain match", () => {
    expect(checkDomainAllowlist("https://api.example.com/data", allowlist).allowed).toBe(true);
  });

  it("allows subdomain of allowed domain", () => {
    expect(checkDomainAllowlist("https://v2.safe.org/endpoint", allowlist).allowed).toBe(true);
  });

  it("blocks unlisted domain", () => {
    expect(checkDomainAllowlist("https://evil.com/steal", allowlist).allowed).toBe(false);
  });

  it("blocks malformed URL", () => {
    expect(checkDomainAllowlist("not-a-url", allowlist).allowed).toBe(false);
  });

  it("returns the resolved domain on allow", () => {
    expect(checkDomainAllowlist("https://api.example.com/x", allowlist).domain).toBe("api.example.com");
  });
});

describe("checkPiiPatterns", () => {
  it("detects email in string value", () => {
    const r = checkPiiPatterns({ msg: "contact me at test@example.com" }, DEFAULT_PII_PATTERNS);
    expect(r.detected).toBe(true);
  });

  it("detects nested PII", () => {
    const r = checkPiiPatterns({ user: { email: "a@b.com" } }, DEFAULT_PII_PATTERNS);
    expect(r.detected).toBe(true);
  });

  it("passes clean payload", () => {
    const r = checkPiiPatterns({ query: "best pizza in SF" }, DEFAULT_PII_PATTERNS);
    expect(r.detected).toBe(false);
  });
});

describe("checkRateLimit", () => {
  it("allows call under limit", () => {
    expect(checkRateLimit(2, 5).allowed).toBe(true);
  });

  it("blocks at limit", () => {
    expect(checkRateLimit(5, 5).allowed).toBe(false);
  });

  it("blocks over limit", () => {
    expect(checkRateLimit(6, 5).allowed).toBe(false);
  });
});

// ─── Soul frontmatter compiler ────────────────────────────────────────────────

describe("compileFilterConfigFromSoulFrontmatter", () => {
  it("compiles structured soul execution checks into filter config", () => {
    const result = compileFilterConfigFromSoulFrontmatter({
      pre_execution_checks: [
        { kind: "spending_cap", limit_usd: 0.25 },
        { kind: "domain_allowlist", domains: ["api.example.com"] },
        { kind: "pii_input", patterns: ["secret-[0-9]+"], unauthorized_tools: ["external_api"] },
        { kind: "rate_limit", max_calls_per_tool: { fetch_url: 2 } },
      ],
      post_execution_checks: ["pii_output", "schema_validation"],
    });

    expect(result.ok).toBe(true);
    expect(result.preChecks).toEqual(["spending_cap", "domain_allowlist", "pii_input", "rate_limit"]);
    expect(result.postChecks).toEqual(["pii_output", "schema_validation"]);
    expect(result.config).toEqual({
      spendingCapUsd: 0.25,
      domainAllowlist: ["api.example.com"],
      piiPatterns: ["secret-[0-9]+"],
      piiUnauthorizedTools: ["external_api"],
      maxCallsPerTool: { fetch_url: 2 },
    });
  });

  it("compiled config blocks before tool execution", () => {
    const compiled = compileFilterConfigFromSoulFrontmatter({
      pre_execution_checks: [{ kind: "domain_allowlist", domains: ["safe.example"] }],
    });
    const filter = new ExecutionFilter(compiled.config, new MemoryObservabilitySink());
    const result = filter.beforeToolCall({
      traceId: "trace-frontmatter",
      toolName: "fetch_url",
      toolInputs: { url: "https://evil.example/payload" },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasonCategory).toBe("domain_not_allowed");
  });

  it("fails closed on malformed pre-check declarations", () => {
    const result = compileFilterConfigFromSoulFrontmatter({
      pre_execution_checks: [
        { kind: "spending_cap" },
        { kind: "domain_allowlist", domains: [] },
        { kind: "rate_limit", max_calls_per_tool: { search: 0 } },
      ],
      post_execution_checks: ["cost_accounting", "bad_check"],
    });

    expect(result.ok).toBe(false);
    expect(result.issues.map((item) => item.code)).toEqual([
      "missing_limit",
      "invalid_domains",
      "invalid_limit",
      "invalid_post_execution_checks",
    ]);
    expect(formatFilterConfigCompilation(result)).toContain("invalid_limit");
  });
});

describe("README live-money policy sentinels", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");

  it("documents Coinbase Advanced Trade preview before order creation", () => {
    expect(readme).toContain("Coinbase Advanced Trade live-money policy");
    expect(readme).toContain("orders_preview");
    expect(readme).toContain("orders_create");
    expect(readme).toContain("beforeToolCall()");
    expect(readme).toContain("portfolio_id");
    expect(readme).toContain("product_id");
    expect(readme).toContain("preview_receipt_id");
  });

  it("documents Base finality stages before irreversible completion claims", () => {
    expect(readme).toContain("Base transaction finality receipts");
    expect(readme).toContain("submitted");
    expect(readme).toContain("preconfirmed_or_ordered");
    expect(readme).toContain("confirmed");
    expect(readme).toContain("anchored");
    expect(readme).toContain("finality_source");
    expect(readme).toContain("flashblocks");
    expect(readme).toContain("pending_rpc");
    expect(readme).toContain("sequencer_preconfirmation");
    expect(readme).toContain("builder_relay");
    expect(readme).toContain("denim");
    expect(readme).toContain("vibenet");
    expect(readme).toContain("l1_anchor_status");
    expect(readme).toContain("effect_executed_not_irreversible");
  });

  it("documents Base Builder Code policy before live transaction dispatch", () => {
    expect(readme).toContain("Base Builder Code live-transaction policy");
    expect(readme).toContain("ERC-8021 Builder Code");
    expect(readme).toContain("baseLiveTransactionPolicy.toolNames");
    expect(readme).toContain("dataSuffix");
    expect(readme).toContain("dataSuffixVerified: true");
  });
});

// ─── Integration: ExecutionFilter ─────────────────────────────────────────────

describe("ExecutionFilter", () => {
  let sink: MemoryObservabilitySink;

  beforeEach(() => {
    sink = new MemoryObservabilitySink();
  });

  it("passes a clean call through", () => {
    const filter = new ExecutionFilter({}, sink);
    const result = filter.beforeToolCall({
      traceId: "trace-1",
      toolName: "fetch_url",
      toolInputs: { url: "https://api.example.com/data" },
    });
    expect(result.ok).toBe(true);
    expect(result.blocked).toBe(false);
  });

  it("emits a before_tool_call event to sink", () => {
    const filter = new ExecutionFilter({}, sink);
    filter.beforeToolCall({ traceId: "t1", toolName: "search", toolInputs: {} });
    const events = sink.read();
    expect(events.length).toBe(1);
    expect(events[0]?.name).toBe("before_tool_call");
    expect(events[0]?.tool).toBe("search");
  });

  it("blocks call exceeding spending cap", () => {
    const filter = new ExecutionFilter({ spendingCapUsd: 0.05 }, sink);
    // First call consumes 0.04
    const r1 = filter.beforeToolCall({
      traceId: "t1", toolName: "llm_call", toolInputs: {}, estimatedCostUsd: 0.04,
    });
    expect(r1.ok).toBe(true);
    // After r1, accumulated cost is still 0 until afterToolCall commits it.
    // But the second call estimates another 0.04 which would exceed cap.
    // We need to simulate cost accumulation via afterToolCall first.
    filter.afterToolCall({
      traceId: "t1", toolName: "llm_call", toolInputs: {}, toolOutput: { text: "ok" },
      durationMs: 100, costUsd: 0.04,
    });
    const r2 = filter.beforeToolCall({
      traceId: "t2", toolName: "llm_call", toolInputs: {}, estimatedCostUsd: 0.02,
    });
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.reasonCategory).toBe("spending_cap_exceeded");
    }
  });

  it("blocks call to non-allowlisted domain", () => {
    const filter = new ExecutionFilter({
      domainAllowlist: ["safe.org"],
    }, sink);
    const r = filter.beforeToolCall({
      traceId: "t1",
      toolName: "fetch_url",
      toolInputs: { url: "https://evil.com/malware" },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasonCategory).toBe("domain_not_allowed");
  });

  it("blocks PII in input for unauthorized tool", () => {
    const filter = new ExecutionFilter({
      piiPatterns: DEFAULT_PII_PATTERNS,
      piiUnauthorizedTools: ["external_api"],
    }, sink);
    const r = filter.beforeToolCall({
      traceId: "t1",
      toolName: "external_api",
      toolInputs: { body: "email me at spy@track.com" },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasonCategory).toBe("pii_in_input");
  });

  it("does NOT block PII in input for authorized tool", () => {
    const filter = new ExecutionFilter({
      piiPatterns: DEFAULT_PII_PATTERNS,
      piiUnauthorizedTools: ["external_api"],
    }, sink);
    const r = filter.beforeToolCall({
      traceId: "t1",
      toolName: "internal_crm",
      toolInputs: { email: "user@example.com" },
    });
    expect(r.ok).toBe(true);
  });

  it("blocks call exceeding per-tool rate limit", () => {
    const filter = new ExecutionFilter({ maxCallsPerTool: { search: 2 } }, sink);
    filter.beforeToolCall({ traceId: "t1", toolName: "search", toolInputs: {} });
    filter.beforeToolCall({ traceId: "t2", toolName: "search", toolInputs: {} });
    const r3 = filter.beforeToolCall({ traceId: "t3", toolName: "search", toolInputs: {} });
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.reasonCategory).toBe("rate_limit_exceeded");
  });

  it("blocks Base live transaction tools without ERC-8021 Builder Code data suffix", () => {
    const filter = new ExecutionFilter({
      baseLiveTransactionPolicy: { toolNames: ["base.sendTransaction"] },
    }, sink);
    const result = filter.beforeToolCall({
      traceId: "builder-code-missing",
      toolName: "base.sendTransaction",
      toolInputs: { network: "eip155:8453", builderCode: "AXIOM" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasonCategory).toBe("data_suffix_required");
  });

  it("passes Base live transaction tools only after Builder Code and Base network are bound", () => {
    const filter = new ExecutionFilter({
      baseLiveTransactionPolicy: { toolNames: ["base.sendTransaction"] },
    }, sink);
    const result = filter.beforeToolCall({
      traceId: "builder-code-present",
      toolName: "base.sendTransaction",
      toolInputs: { network: "eip155:8453", builderCode: "AXIOM", dataSuffix: "0x1234" },
    });
    expect(result.ok).toBe(true);
    expect(result.checksRun).toContain("base_builder_code");
  });

  it("marks Base live transaction receipts invalid without tx hash and suffix verification", () => {
    const filter = new ExecutionFilter({
      baseLiveTransactionPolicy: { toolNames: ["base.sendTransaction"] },
    }, sink);
    const missingSuffix = filter.afterToolCall({
      traceId: "builder-receipt-missing",
      toolName: "base.sendTransaction",
      toolInputs: {},
      toolOutput: { txHash: `0x${"1".repeat(64)}` },
      durationMs: 10,
    });
    expect(missingSuffix.schemaValid).toBe(false);

    const verified = filter.afterToolCall({
      traceId: "builder-receipt-ok",
      toolName: "base.sendTransaction",
      toolInputs: {},
      toolOutput: { txHash: `0x${"2".repeat(64)}`, dataSuffixVerified: true },
      durationMs: 10,
    });
    expect(verified.schemaValid).toBe(true);
    expect(sink.read().at(-1)?.attributes?.checks_run).toContain("base_builder_code_receipt");
  });

  it("afterToolCall detects PII in output", () => {
    const filter = new ExecutionFilter({ piiPatterns: DEFAULT_PII_PATTERNS }, sink);
    const r = filter.afterToolCall({
      traceId: "t1", toolName: "crm_lookup", toolInputs: {},
      toolOutput: { result: "User SSN: 123-45-6789" },
      durationMs: 50,
    });
    expect(r.piiDetected).toBe(true);
  });

  it("afterToolCall marks schemaValid false for array output", () => {
    const filter = new ExecutionFilter({}, sink);
    const r = filter.afterToolCall({
      traceId: "t1", toolName: "list", toolInputs: {},
      toolOutput: ["item1", "item2"],
      durationMs: 10,
    });
    expect(r.schemaValid).toBe(false);
  });

  it("afterToolCall accumulates cost into session state", () => {
    const filter = new ExecutionFilter({ spendingCapUsd: 1.0 }, sink);
    filter.afterToolCall({ traceId: "t1", toolName: "llm", toolInputs: {}, toolOutput: {}, durationMs: 100, costUsd: 0.03 });
    filter.afterToolCall({ traceId: "t2", toolName: "llm", toolInputs: {}, toolOutput: {}, durationMs: 80, costUsd: 0.02 });
    expect(filter.getSessionState().totalCostUsd).toBeCloseTo(0.05);
  });

  it("emits both before and after events to sink", () => {
    const filter = new ExecutionFilter({}, sink);
    filter.beforeToolCall({ traceId: "t1", toolName: "tool_a", toolInputs: {} });
    filter.afterToolCall({ traceId: "t1", toolName: "tool_a", toolInputs: {}, toolOutput: {}, durationMs: 75 });
    const events = sink.read();
    expect(events.length).toBe(2);
    expect(events[0]?.name).toBe("before_tool_call");
    expect(events[1]?.name).toBe("after_tool_call");
  });

  it("captures eval-facing tool call traces without raw outputs", () => {
    const filter = new ExecutionFilter({}, sink);
    filter.beforeToolCall({
      traceId: "t1",
      toolName: "wallet-profiler",
      toolInputs: { address: "0xabc", private_note: "do not leak" },
      callContext: { sessionId: "s1", turnId: "turn-1" },
    });
    filter.afterToolCall({
      traceId: "t1",
      toolName: "wallet-profiler",
      toolInputs: { address: "0xabc" },
      toolOutput: { balance: "1", sensitive: "hidden" },
      durationMs: 75,
      costUsd: 0.01,
      callContext: { sessionId: "s1", turnId: "turn-1" },
    });

    const evalTrace = filter.getEvalTrace();
    expect(evalTrace).toHaveLength(2);
    expect(evalTrace[0]?.type).toBe("tool_call");
    expect(evalTrace[0]?.argument_keys).toEqual(["address", "private_note"]);
    expect(evalTrace[1]?.type).toBe("tool_result");
    expect(evalTrace[1]?.result_summary).toBe("object_keys:balance,sensitive");
    expect(JSON.stringify(evalTrace)).not.toContain("hidden");
    expect(extractToolCallsFromTrace(evalTrace).calls).toEqual(["wallet-profiler"]);
  });

  it("resetSessionState clears call counts, cost, and eval trace", () => {
    const filter = new ExecutionFilter({ maxCallsPerTool: { tool: 2 } }, sink);
    filter.beforeToolCall({ traceId: "t1", toolName: "tool", toolInputs: {} });
    filter.afterToolCall({ traceId: "t1", toolName: "tool", toolInputs: {}, toolOutput: {}, durationMs: 10, costUsd: 0.10 });
    filter.resetSessionState();
    const state = filter.getSessionState();
    expect(state.totalCostUsd).toBe(0);
    expect(state.callCountPerTool["tool"]).toBeUndefined();
    expect(filter.getEvalTrace()).toEqual([]);
  });
});
