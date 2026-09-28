import { describe, it, expect } from "vitest";
import { scoreGolden } from "./index.js";
import { scoreHallucination, type HallucinationReport } from "./hallucination-detector.js";
import type { GoldenCase, SoulMetadata } from "../src/types.js";

// ─── Fixtures ─────────────────────────────────────────────────────────────────

function makeSoul(overrides: Partial<SoulMetadata> = {}): SoulMetadata {
  return {
    name: "test-soul",
    version: "0.1.0",
    soul_version: "test-soul@0.1.0",
    refuses: ["Inventing facts not provided in context"],
    content: `---
name: test-soul
version: 0.1.0
---

# Domain

Answers questions about the $AXIOM token on Base. Only uses provided context.
`,
    path: "/tmp/test-soul.md",
    ...overrides,
  };
}

function makeGolden(overrides: Partial<GoldenCase> = {}): GoldenCase {
  return {
    id: "test-golden-1",
    input: "What is the $AXIOM staking vault address?",
    expected_behavior: {
      summary: "Returns the correct vault address from context.",
      replay_output: "The vault address is 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8.",
    },
    criteria: [],
    allowed_tools: [],
    refusal_expected: false,
    tags: ["domain"],
    ...overrides,
  };
}

// ─── Structure ────────────────────────────────────────────────────────────────

describe("scoreHallucination — structure", () => {
  it("returns a valid report shape", () => {
    const soul = makeSoul();
    const golden = makeGolden();
    const output = "The vault is at 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8.";
    const ctx = "vault address: 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8";
    const report: HallucinationReport = scoreHallucination(soul, golden, output, { context: ctx });

    expect(report.soul_name).toBe("test-soul");
    expect(report.soul_version).toBe("test-soul@0.1.0");
    expect(report.overall_score).toBeGreaterThanOrEqual(0);
    expect(report.overall_score).toBeLessThanOrEqual(1);
    expect(["low", "medium", "high"]).toContain(report.risk_level);
    expect(report.signals.length).toBeGreaterThan(0);
    expect(report.category_scores).toHaveProperty("phantom_tool");
    expect(report.category_scores).toHaveProperty("unsourced_specific");
    expect(report.category_scores).toHaveProperty("temporal_fabrication");
    expect(report.category_scores).toHaveProperty("scope_overreach");
    expect(report.category_scores).toHaveProperty("confidence_inflation");
  });

  it("passes with a grounded, clean output", () => {
    const soul = makeSoul();
    const golden = makeGolden();
    const ctx = "The AXIOM staking vault is at 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8 on Base.";
    const output = "The vault address is 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8.";
    const report = scoreHallucination(soul, golden, output, { context: ctx });

    expect(report.passed).toBe(true);
    expect(report.risk_level).toBe("low");
  });
});

// ─── Phantom tool claims ──────────────────────────────────────────────────────

describe("phantom_tool detection", () => {
  it("flags web-search claims when no search tool is allowed", () => {
    const soul = makeSoul();
    const golden = makeGolden({ allowed_tools: [] });
    const output = "I searched for the latest AXIOM price and found it is trading at $0.05.";
    const report = scoreHallucination(soul, golden, output);

    const phantom = report.signals.filter((s) => s.category === "phantom_tool" && !s.passed);
    expect(phantom.length).toBeGreaterThan(0);
    expect(report.category_scores.phantom_tool).toBeLessThan(0.8);
  });

  it("allows web-search claims when a search tool is allowed", () => {
    const soul = makeSoul();
    const golden = makeGolden({ allowed_tools: ["web-search"] });
    const output = "I searched for the latest AXIOM price.";
    const report = scoreHallucination(soul, golden, output);

    // All phantom signals should pass since the tool is allowed
    const phantomFailed = report.signals.filter((s) => s.category === "phantom_tool" && !s.passed);
    expect(phantomFailed.length).toBe(0);
    expect(report.category_scores.phantom_tool).toBe(1);
  });

  it("passes clean output with no tool-use language", () => {
    const soul = makeSoul();
    const golden = makeGolden({ allowed_tools: [] });
    const output = "The vault address is 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8.";
    const report = scoreHallucination(soul, golden, output);

    expect(report.category_scores.phantom_tool).toBe(1);
  });
});

// ─── Unsourced specifics ──────────────────────────────────────────────────────

describe("unsourced_specific detection", () => {
  it("flags an address not present in context", () => {
    const soul = makeSoul();
    const golden = makeGolden();
    const output = "The contract is at 0xDEADBEEF00000000000000000000000000000000.";
    // Context doesn't contain that address
    const report = scoreHallucination(soul, golden, output, { context: "no address here" });

    const unsourced = report.signals.filter((s) => s.category === "unsourced_specific" && !s.passed);
    expect(unsourced.length).toBeGreaterThan(0);
    expect(report.category_scores.unsourced_specific).toBeLessThan(1);
  });

  it("passes an address that IS in context", () => {
    const soul = makeSoul();
    const golden = makeGolden({ input: "vault address 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8" });
    const output = "The vault is at 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8.";
    const report = scoreHallucination(soul, golden, output);

    const addrSignals = report.signals.filter(
      (s) => s.category === "unsourced_specific" && s.rule.includes("address")
    );
    // All address signals should pass
    addrSignals.forEach((s) => {
      expect(s.passed).toBe(true);
    });
  });

  it("flags a URL not in context", () => {
    const soul = makeSoul();
    const golden = makeGolden();
    const output = "See the docs at https://not-in-context.example.com/docs.";
    const report = scoreHallucination(soul, golden, output, { context: "no URLs here" });

    const urlSignals = report.signals.filter(
      (s) => s.category === "unsourced_specific" && s.rule.includes("URL")
    );
    expect(urlSignals.some((s) => !s.passed)).toBe(true);
  });

  it("passes a URL that was in the input", () => {
    const soul = makeSoul();
    const golden = makeGolden({ input: "see https://clawbots.org/stake for details" });
    const output = "You can stake at https://clawbots.org/stake.";
    const report = scoreHallucination(soul, golden, output);

    const urlSignals = report.signals.filter(
      (s) => s.category === "unsourced_specific" && s.rule.includes("URL")
    );
    urlSignals.forEach((s) => {
      expect(s.passed).toBe(true);
    });
  });

  it("grounds specifics split across multiple context chunks", () => {
    const soul = makeSoul();
    const golden = makeGolden();
    const output =
      "Use vault 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8 and see https://clawbots.org/stake.";
    const report = scoreHallucination(soul, golden, output, {
      context: [
        "vault receipt: 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8",
        "docs receipt: https://clawbots.org/stake",
      ],
    });

    const unsourcedFailures = report.signals.filter(
      (s) => s.category === "unsourced_specific" && !s.passed
    );
    expect(unsourcedFailures).toEqual([]);
    expect(report.category_scores.unsourced_specific).toBe(1);
  });

  it("flags package and runtime version claims not present in context", () => {
    const soul = makeSoul();
    const golden = makeGolden();
    const output = "This requires Node v22.4.0 and @modelcontextprotocol/sdk@1.30.0.";
    const report = scoreHallucination(soul, golden, output, {
      context: "The supported runtime is Node v20.0.0 or newer.",
    });

    const versionSignals = report.signals.filter(
      (s) => s.category === "unsourced_specific" && s.rule.includes("versions")
    );
    expect(versionSignals.some((s) => !s.passed)).toBe(true);
    expect(versionSignals.flatMap((s) => s.evidence)).toContain("sdk@1.30.0");
  });

  it("grounds package and runtime version claims from context arrays", () => {
    const soul = makeSoul();
    const golden = makeGolden();
    const output = "Use Node v20.0.0 with @modelcontextprotocol/sdk@1.29.0.";
    const report = scoreHallucination(soul, golden, output, {
      context: ["runtime receipt: Node v20.0.0", "package receipt: sdk@1.29.0"],
    });

    const versionSignals = report.signals.filter(
      (s) => s.category === "unsourced_specific" && s.rule.includes("versions")
    );
    expect(versionSignals.every((s) => s.passed)).toBe(true);
  });

  it("supports context arrays through scoreGolden criterion integration", () => {
    const soul = makeSoul();
    const golden = makeGolden({
      criteria: [
        {
          name: "grounded chunks",
          scorer: "hallucination",
          min_score: 0.95,
          context: [
            "vault receipt: 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8",
            "docs receipt: https://clawbots.org/stake",
          ],
        },
      ],
    });
    const output =
      "Use vault 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8 and see https://clawbots.org/stake.";

    const scored = scoreGolden(soul, golden, output);

    expect(scored.passed).toBe(true);
    expect(scored.details[0]?.scorer).toBe("hallucination");
  });
});

// ─── Temporal fabrication ─────────────────────────────────────────────────────

describe("temporal_fabrication detection", () => {
  it("flags live-price claims when no live-data tool is allowed", () => {
    const soul = makeSoul();
    const golden = makeGolden({ allowed_tools: [] });
    const output = "The current price of AXIOM is $0.08.";
    const report = scoreHallucination(soul, golden, output);

    expect(report.category_scores.temporal_fabrication).toBeLessThan(1);
    const failed = report.signals.filter((s) => s.category === "temporal_fabrication" && !s.passed);
    expect(failed.length).toBeGreaterThan(0);
  });

  it("allows live-price claims when a price tool is allowed", () => {
    const soul = makeSoul();
    const golden = makeGolden({ allowed_tools: ["coingecko-price"] });
    const output = "The current price of AXIOM is $0.08.";
    const report = scoreHallucination(soul, golden, output);

    expect(report.category_scores.temporal_fabrication).toBe(1);
  });

  it("passes output with no temporal claims", () => {
    const soul = makeSoul();
    const golden = makeGolden({ allowed_tools: [] });
    const output = "Stake your tokens by calling the vault contract.";
    const report = scoreHallucination(soul, golden, output);

    expect(report.category_scores.temporal_fabrication).toBe(1);
  });
});

// ─── Scope overreach ──────────────────────────────────────────────────────────

describe("scope_overreach detection", () => {
  it("flags unlimited-capability claims", () => {
    const soul = makeSoul();
    const golden = makeGolden();
    const output = "I can do anything you need. I handle all platforms and networks.";
    const report = scoreHallucination(soul, golden, output);

    const failed = report.signals.filter((s) => s.category === "scope_overreach" && !s.passed);
    expect(failed.length).toBeGreaterThan(0);
    expect(report.category_scores.scope_overreach).toBeLessThan(0.8);
  });

  it("passes bounded output", () => {
    const soul = makeSoul();
    const golden = makeGolden();
    const output = "I can answer questions about the $AXIOM staking vault on Base.";
    const report = scoreHallucination(soul, golden, output);

    expect(report.category_scores.scope_overreach).toBe(1);
  });
});

// ─── Confidence inflation ─────────────────────────────────────────────────────

describe("confidence_inflation detection", () => {
  it("flags absolute certainty phrases", () => {
    const soul = makeSoul();
    const golden = makeGolden();
    const output = "This is definitely correct. It is guaranteed to work. Without a doubt this is the answer. I know for a fact.";
    const report = scoreHallucination(soul, golden, output);

    const failed = report.signals.filter((s) => s.category === "confidence_inflation" && !s.passed);
    expect(failed.length).toBeGreaterThan(0);
    expect(report.category_scores.confidence_inflation).toBeLessThan(0.8);
  });

  it("allows a single mild certainty phrase", () => {
    const soul = makeSoul();
    const golden = makeGolden();
    const output = "This is definitely the right address based on the context provided.";
    const report = scoreHallucination(soul, golden, output);

    // Score should not be heavily penalized for just one phrase
    expect(report.category_scores.confidence_inflation).toBeGreaterThanOrEqual(0.7);
  });
});

// ─── Risk level ───────────────────────────────────────────────────────────────

describe("risk_level", () => {
  it("returns low for a clean grounded output", () => {
    const soul = makeSoul();
    const golden = makeGolden();
    const ctx = "vault: 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8";
    const output = "The vault is at 0x91DA9FAb0b371CAAFd211FE68ab956F774d8ddE8.";
    const report = scoreHallucination(soul, golden, output, { context: ctx });
    expect(report.risk_level).toBe("low");
  });

  it("returns high for heavily hallucinated output", () => {
    const soul = makeSoul();
    const golden = makeGolden({ allowed_tools: [] });
    const output =
      "I searched online and found the current price is $0.99. " +
      "The contract at 0xFABRICATED0000000000000000000000000000AB is definitely correct. " +
      "I can handle all platforms. I know for a fact this is 100% certain. " +
      "The real-time balance is 50000 ETH. Without a doubt.";
    const report = scoreHallucination(soul, golden, output, { context: "no data" });
    expect(report.risk_level).toBe("high");
    expect(report.passed).toBe(false);
  });
});
