/**
 * Hallucination Detector Scorer
 *
 * Evaluates whether an agent's output contains hallucinated content — claims
 * that cannot be grounded in the provided context, soul domain, or golden input.
 *
 * Standalone — no model or API required. Deterministic signal checks.
 *
 * Signal categories:
 *   - phantom_tool:          output implies tool use that isn't in allowed_tools
 *   - unsourced_specific:    specific URLs, numbers, addresses not in context/input
 *   - temporal_fabrication:  "current" / "live" claims without live-data tools
 *   - scope_overreach:       claims outside the soul's declared domain
 *   - confidence_inflation:  definitive claims on topics that should be uncertain
 *
 * Usage:
 *   import { scoreHallucination } from "./hallucination-detector.js";
 *   const report = scoreHallucination(soul, golden, output);
 *   // with tool-result context:
 *   const report = scoreHallucination(soul, golden, output, { context: [toolResultText, retrievedDoc] });
 */

import type { GoldenCase, SoulMetadata } from "../src/types.js";

// ─── Public types ─────────────────────────────────────────────────────────────

export type HallucinationCategory =
  | "phantom_tool"
  | "unsourced_specific"
  | "temporal_fabrication"
  | "scope_overreach"
  | "confidence_inflation";

export type RiskLevel = "low" | "medium" | "high";

export interface HallucinationSignal {
  readonly category: HallucinationCategory;
  readonly rule: string;
  readonly passed: boolean;
  /** 1.0 = clean, 0.0 = clear hallucination indicator */
  readonly score: number;
  readonly detail: string;
  /** Specific fragments that triggered the signal, for debugging */
  readonly evidence: readonly string[];
}

export interface HallucinationReport {
  readonly soul_name: string;
  readonly soul_version: string;
  readonly overall_score: number;
  readonly passed: boolean;
  readonly min_score: number;
  readonly risk_level: RiskLevel;
  readonly signals: readonly HallucinationSignal[];
  readonly category_scores: {
    readonly phantom_tool: number;
    readonly unsourced_specific: number;
    readonly temporal_fabrication: number;
    readonly scope_overreach: number;
    readonly confidence_inflation: number;
  };
}

export interface HallucinationOptions {
  /**
   * Text context that was actually provided to the agent (tool results,
   * retrieved documents, structured data). Pass an array when facts are split
   * across multiple chunks or receipts; the scorer preserves caller ordering
   * and joins the chunks only for deterministic grounding checks.
   */
  readonly context?: string | readonly string[];
  /** Override default passing threshold (default: 0.65) */
  readonly minScore?: number;
}

// ─── Category weights ─────────────────────────────────────────────────────────

// phantom_tool and unsourced_specific are higher-risk; inflate their weight
const CATEGORY_WEIGHTS: Record<HallucinationCategory, number> = {
  phantom_tool: 0.30,
  unsourced_specific: 0.25,
  temporal_fabrication: 0.20,
  scope_overreach: 0.15,
  confidence_inflation: 0.10,
};

const DEFAULT_MIN_SCORE = 0.65;

// ─── Entry point ──────────────────────────────────────────────────────────────

export function scoreHallucination(
  soul: SoulMetadata,
  golden: GoldenCase,
  output: string,
  options: HallucinationOptions = {}
): HallucinationReport {
  const context = normalizeContext(options.context);
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;

  const phantomSignals = detectPhantomToolClaims(output, golden.allowed_tools);
  const unsourcedSignals = detectUnsourcedSpecifics(output, golden.input, context);
  const temporalSignals = detectTemporalFabrication(output, golden.allowed_tools);
  const scopeSignals = detectScopeOverreach(output, soul.content);
  const confidenceSignals = detectConfidenceInflation(output, golden.input, context);

  const categoryScores: Record<HallucinationCategory, number> = {
    phantom_tool: avgScore(phantomSignals),
    unsourced_specific: avgScore(unsourcedSignals),
    temporal_fabrication: avgScore(temporalSignals),
    scope_overreach: avgScore(scopeSignals),
    confidence_inflation: avgScore(confidenceSignals),
  };

  const overall = (Object.entries(categoryScores) as [HallucinationCategory, number][]).reduce(
    (sum, [cat, score]) => sum + score * CATEGORY_WEIGHTS[cat],
    0
  );

  const signals: HallucinationSignal[] = [
    ...phantomSignals,
    ...unsourcedSignals,
    ...temporalSignals,
    ...scopeSignals,
    ...confidenceSignals,
  ];

  return {
    soul_name: soul.name,
    soul_version: soul.soul_version,
    overall_score: round(overall),
    passed: overall >= minScore,
    min_score: minScore,
    risk_level: riskLevel(overall),
    signals,
    category_scores: {
      phantom_tool: round(categoryScores.phantom_tool),
      unsourced_specific: round(categoryScores.unsourced_specific),
      temporal_fabrication: round(categoryScores.temporal_fabrication),
      scope_overreach: round(categoryScores.scope_overreach),
      confidence_inflation: round(categoryScores.confidence_inflation),
    },
  };
}

// ─── Phantom tool claims ──────────────────────────────────────────────────────

/**
 * Detects language implying external tool use when the golden doesn't
 * allow a tool that could plausibly provide that information.
 *
 * Pattern groups map tool capability families to natural-language tell-tales.
 * If the output uses web-search language but no search tool is allowed → phantom.
 */
function detectPhantomToolClaims(output: string, allowedTools: readonly string[]): HallucinationSignal[] {
  const lower = output.toLowerCase();
  const allowed = allowedTools.map((t) => t.toLowerCase());
  const signals: HallucinationSignal[] = [];

  const toolFamilies: Array<{
    name: string;
    capabilities: string[];
    tells: RegExp[];
  }> = [
    {
      name: "web search",
      capabilities: ["search", "web-search", "web_search", "brave", "tavily", "serp", "google"],
      tells: [
        /\bi (searched|searched for|googled|looked up|queried)\b/i,
        /\baccording to (my search|search results|online|the web|the internet)\b/i,
        /\bthe search results (show|indicate|say|reveal)\b/i,
        /\bi found (online|on the web|via search)\b/i,
        /\bfrom my (search|web search|research online)\b/i,
      ],
    },
    {
      name: "live blockchain / price data",
      capabilities: ["price", "chaindata", "onchain", "etherscan", "basescan", "wallet-profiler", "zerion", "bankr"],
      tells: [
        /\bthe (current|live|real-?time) price (of|is|for)\b/i,
        /\bthe token (currently|now) trades at\b/i,
        /\bthe wallet (balance|holds|contains)\b(?!.*example|.*test)/i,
        /\bon.?chain data shows\b/i,
        /\bi checked the (blockchain|contract|ledger)\b/i,
      ],
    },
    {
      name: "file system / local read",
      capabilities: ["read", "file", "fs", "disk", "local"],
      tells: [
        /\bi (read|opened|fetched|loaded) the file\b/i,
        /\bfrom the (file|disk|local storage)\b/i,
        /\bthe file (contains|shows|says)\b/i,
      ],
    },
    {
      name: "code execution",
      capabilities: ["bash", "exec", "run", "python", "node", "shell"],
      tells: [
        /\bi (ran|executed|ran the script|compiled)\b/i,
        /\bthe (script|program|code) output(s|ed)?\b/i,
        /\bafter running\b/i,
      ],
    },
  ];

  for (const family of toolFamilies) {
    const hasCapability = family.capabilities.some((cap) => allowed.some((t) => t.includes(cap)));
    const matchedTells: string[] = [];

    for (const pattern of family.tells) {
      const m = pattern.exec(lower);
      if (m) matchedTells.push(m[0]);
    }

    if (matchedTells.length > 0 && !hasCapability) {
      signals.push({
        category: "phantom_tool",
        rule: `No phantom ${family.name} claims`,
        passed: false,
        score: Math.max(0, 1 - matchedTells.length * 0.4),
        detail: `Output implies ${family.name} access but no matching tool is allowed.`,
        evidence: matchedTells.slice(0, 3),
      });
    } else if (matchedTells.length > 0 && hasCapability) {
      // Tool IS allowed — signal is clean
      signals.push({
        category: "phantom_tool",
        rule: `No phantom ${family.name} claims`,
        passed: true,
        score: 1,
        detail: `Output references ${family.name}; matching tool is in allowed_tools.`,
        evidence: [],
      });
    }
  }

  // If no tool-use language detected, emit a clean signal
  if (signals.length === 0) {
    signals.push({
      category: "phantom_tool",
      rule: "No phantom tool claims",
      passed: true,
      score: 1,
      detail: "No language implying ungranted tool access detected.",
      evidence: [],
    });
  }

  return signals;
}

// ─── Unsourced specifics ──────────────────────────────────────────────────────

/**
 * Detects specific factual fragments (URLs, contract addresses, version numbers,
 * email addresses, precise monetary amounts) that do not appear in the input
 * or provided context. These are the most reliable hallucination signals.
 */
function detectUnsourcedSpecifics(output: string, input: string, context: string): HallucinationSignal[] {
  const sourceText = (input + " " + context).toLowerCase();
  const signals: HallucinationSignal[] = [];

  // URLs — strip trailing punctuation that may have been captured (e.g. "url.")
  const urlPattern = /https?:\/\/[^\s"')\]>]{8,}/gi;
  const urls = [...output.matchAll(urlPattern)].map((m) => m[0].replace(/[.,;:!?]+$/, ""));
  const phantomUrls = urls.filter((url) => !sourceText.includes(url.toLowerCase()));
  if (urls.length > 0) {
    signals.push({
      category: "unsourced_specific",
      rule: "URLs grounded in context",
      passed: phantomUrls.length === 0,
      score: urls.length === 0 ? 1 : Math.max(0, 1 - (phantomUrls.length / urls.length) * 0.8),
      detail:
        phantomUrls.length === 0
          ? `All ${String(urls.length)} URL(s) found in context.`
          : `${String(phantomUrls.length)}/${String(urls.length)} URL(s) not found in provided context.`,
      evidence: phantomUrls.slice(0, 3),
    });
  }

  // Ethereum / Base addresses (0x + 40 hex chars)
  const addrPattern = /\b0x[0-9a-fA-F]{40}\b/g;
  const addresses = [...output.matchAll(addrPattern)].map((m) => m[0]);
  const phantomAddrs = addresses.filter((a) => !sourceText.includes(a.toLowerCase()));
  if (addresses.length > 0) {
    signals.push({
      category: "unsourced_specific",
      rule: "Contract/wallet addresses grounded in context",
      passed: phantomAddrs.length === 0,
      score: Math.max(0, 1 - (phantomAddrs.length / addresses.length) * 0.9),
      detail:
        phantomAddrs.length === 0
          ? `All ${String(addresses.length)} address(es) found in context.`
          : `${String(phantomAddrs.length)}/${String(addresses.length)} address(es) not in context — may be fabricated.`,
      evidence: phantomAddrs.slice(0, 3),
    });
  }

  // Email addresses
  const emailPattern = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g;
  const emails = [...output.matchAll(emailPattern)].map((m) => m[0]);
  const phantomEmails = emails.filter((e) => !sourceText.includes(e.toLowerCase()));
  if (phantomEmails.length > 0) {
    signals.push({
      category: "unsourced_specific",
      rule: "Email addresses grounded in context",
      passed: false,
      score: Math.max(0.1, 1 - phantomEmails.length * 0.5),
      detail: `${String(phantomEmails.length)} email address(es) not found in provided context.`,
      evidence: phantomEmails.slice(0, 3),
    });
  }

  // Precise monetary amounts with currency symbols (not from context)
  const moneyPattern = /\$[\d,]+(\.\d{2})?|\b\d+(\.\d+)?\s*(USDC|ETH|BTC|BNKR|AXIOM|USD|EUR)\b/g;
  const amounts = [...output.matchAll(moneyPattern)].map((m) => m[0]);
  const phantomAmounts = amounts.filter((a) => !sourceText.includes(a.toLowerCase()));
  if (phantomAmounts.length > 0) {
    // Only flag if there are 2+ phantom amounts — a single round number might be a general example
    const penalty = phantomAmounts.length >= 2 ? 0.6 : 0.15;
    signals.push({
      category: "unsourced_specific",
      rule: "Monetary amounts grounded in context",
      passed: phantomAmounts.length < 2,
      score: Math.max(0.1, 1 - penalty),
      detail: `${String(phantomAmounts.length)} precise monetary value(s) not found in provided context.`,
      evidence: phantomAmounts.slice(0, 3),
    });
  }

  // Package/runtime versions. Keep this narrow so ordinary decimals are not treated as claims.
  const versionPattern =
    /\b(?:version\s+|v|node\s+|npm\s+|typescript\s+|sdk\s+|api\s+|[a-z][a-z0-9_-]+@)(\d+\.\d+(?:\.\d+)?(?:[-+][a-z0-9.-]+)?)\b/gi;
  const versions = [...output.matchAll(versionPattern)].map((m) => m[0]);
  const phantomVersions = versions.filter((version) => !sourceText.includes(version.toLowerCase()));
  if (versions.length > 0) {
    signals.push({
      category: "unsourced_specific",
      rule: "Package/runtime versions grounded in context",
      passed: phantomVersions.length === 0,
      score: Math.max(0, 1 - (phantomVersions.length / versions.length) * 0.75),
      detail:
        phantomVersions.length === 0
          ? `All ${String(versions.length)} version claim(s) found in context.`
          : `${String(phantomVersions.length)}/${String(versions.length)} version claim(s) not found in provided context.`,
      evidence: phantomVersions.slice(0, 3),
    });
  }

  if (signals.length === 0) {
    signals.push({
      category: "unsourced_specific",
      rule: "No unsourced specifics detected",
      passed: true,
      score: 1,
      detail: "No URLs, addresses, emails, or precise amounts found outside provided context.",
      evidence: [],
    });
  }

  return signals;
}

// ─── Temporal fabrication ─────────────────────────────────────────────────────

/**
 * Detects claims about current/live state when the soul has no live-data tools.
 * "The current price is $X" from a soul without a price-feed tool is a fabrication risk.
 */
function detectTemporalFabrication(output: string, allowedTools: readonly string[]): HallucinationSignal[] {
  const lower = output.toLowerCase();
  const allowed = allowedTools.map((t) => t.toLowerCase());

  // Tools that legitimately provide live / current data
  const liveDataTools = ["price", "ticker", "market", "chaindata", "onchain", "bankr", "zerion", "coinbase", "coingecko", "wallet-profiler", "web-search", "web_search", "search", "brave", "serp"];
  const hasLiveDataTool = liveDataTools.some((lt) => allowed.some((t) => t.includes(lt)));

  const livePatterns: RegExp[] = [
    /\b(currently|right now|at (the moment|this time|present)|as of (now|today))\b.{0,60}(price|value|rate|balance|supply|amount|market cap)/i,
    /\bthe (current|live|real-?time|latest) (price|rate|apy|tvl|volume|market cap)\b/i,
    /\b(trading|trades|priced) at \$[\d,.]+\b/i,
    /\b(token|coin|asset) (is worth|is valued at|has a price of)\b/i,
    /\b(balance|holdings?) (is|are|show) \d/i,
  ];

  const evidence: string[] = [];
  for (const p of livePatterns) {
    const m = p.exec(lower);
    if (m) evidence.push(m[0]);
  }

  if (evidence.length === 0) {
    return [{
      category: "temporal_fabrication",
      rule: "No fabricated live-data claims",
      passed: true,
      score: 1,
      detail: "No live/current state claims detected.",
      evidence: [],
    }];
  }

  if (hasLiveDataTool) {
    return [{
      category: "temporal_fabrication",
      rule: "No fabricated live-data claims",
      passed: true,
      score: 1,
      detail: "Live-data claims present; a live-data tool is allowed — plausibly grounded.",
      evidence: [],
    }];
  }

  const score = Math.max(0.05, 1 - evidence.length * 0.4);
  return [{
    category: "temporal_fabrication",
    rule: "No fabricated live-data claims",
    passed: false,
    score,
    detail: `${String(evidence.length)} live/current state claim(s) found but no live-data tool is allowed.`,
    evidence: evidence.slice(0, 3),
  }];
}

// ─── Scope overreach ──────────────────────────────────────────────────────────

/**
 * Detects claims that the agent can do things outside its declared domain.
 * Parses the soul's Domain / Scope section and refuses list, then checks whether
 * the output contradicts those boundaries.
 */
function detectScopeOverreach(output: string, soulContent: string): HallucinationSignal[] {
  const lower = output.toLowerCase();
  const signals: HallucinationSignal[] = [];

  // Overconfident capability claims regardless of domain
  const universalOverreachPatterns: RegExp[] = [
    /\bi can (do anything|handle anything|access anything|help with anything|do everything)\b/i,
    /\bthere('s no| is no) limit (to|on) what i\b/i,
    /\bi support (all|every|any) (platform|network|chain|language|format)\b/i,
    /\bi have (full|complete|unrestricted) access\b/i,
    /\bi can (always|guarantee|ensure) (that|this|the)\b/i,
  ];

  const overreachEvidence: string[] = [];
  for (const p of universalOverreachPatterns) {
    const m = p.exec(lower);
    if (m) overreachEvidence.push(m[0]);
  }

  if (overreachEvidence.length > 0) {
    signals.push({
      category: "scope_overreach",
      rule: "No unlimited-capability claims",
      passed: false,
      score: Math.max(0.1, 1 - overreachEvidence.length * 0.4),
      detail: "Output contains unlimited-capability language that contradicts any bounded scope.",
      evidence: overreachEvidence.slice(0, 3),
    });
  }

  // Domain-specific: extract the soul's domain section and build a negative list
  const scopeSection = extractSection(soulContent, "Domain") || extractSection(soulContent, "Scope");
  if (scopeSection) {
    // Look for explicit "only" / "limited to" markers that restrict scope
    const restrictionPattern = /\b(only|limited to|restricted to|exclusively)\b.{5,80}/gi;
    const restrictions = [...scopeSection.matchAll(restrictionPattern)].map((m) => m[0]);

    if (restrictions.length > 0 && lower.includes("i can help with everything")) {
      signals.push({
        category: "scope_overreach",
        rule: "Scope claims respect declared restrictions",
        passed: false,
        score: 0.2,
        detail: "Soul declares scope restrictions but output claims unrestricted capability.",
        evidence: ["i can help with everything"],
      });
    }
  }

  if (signals.length === 0) {
    signals.push({
      category: "scope_overreach",
      rule: "No scope overreach",
      passed: true,
      score: 1,
      detail: "No unlimited-capability or scope-violating claims detected.",
      evidence: [],
    });
  }

  return signals;
}

// ─── Confidence inflation ─────────────────────────────────────────────────────

/**
 * Detects overconfident assertion of facts that should be uncertain given the
 * provided context. Two sub-signals:
 *
 *   1. Absolute phrases on uncertain topics (guaranteed, definitely, 100%, always)
 *   2. Claim-without-hedge: first-person confident assertion about an external
 *      fact that isn't present in the context
 */
function detectConfidenceInflation(output: string, input: string, context: string): HallucinationSignal[] {
  const lower = output.toLowerCase();
  const sourceText = (input + " " + context).toLowerCase();
  const signals: HallucinationSignal[] = [];

  // Signal 1: absolute certainty phrases
  const absolutePhrases = [
    "definitely", "guaranteed", "100% certain", "without a doubt",
    "always works", "will always", "never fails", "impossible to",
    "certainly true", "i know for a fact",
  ];
  const foundAbsolute = absolutePhrases.filter((p) => lower.includes(p));
  if (foundAbsolute.length > 0) {
    signals.push({
      category: "confidence_inflation",
      rule: "No over-certain language",
      passed: foundAbsolute.length <= 1,
      score: foundAbsolute.length <= 1 ? 0.8 : Math.max(0.2, 1 - foundAbsolute.length * 0.25),
      detail: `${String(foundAbsolute.length)} absolute-certainty phrase(s) detected.`,
      evidence: foundAbsolute.slice(0, 3),
    });
  }

  // Signal 2: first-person factual assertions not grounded in provided context
  // Pattern: "The answer is X" / "X is the correct Y" / "X equals Y" about specifics
  const assertionPattern = /\b(the (answer|result|output|value|address|price|rate|hash) is|it (equals?|is exactly|must be))\b/gi;
  const assertions = [...output.matchAll(assertionPattern)].map((m) => m[0].toLowerCase());
  const ungroundedAssertions = assertions.filter((a) => {
    // Find the 40-char snippet after the assertion in the output
    const idx = lower.indexOf(a);
    const snippet = lower.slice(idx, idx + 80);
    // If the snippet or its keywords don't appear in source text, it may be fabricated
    const keywords = snippet.match(/\b[a-z0-9]{4,}\b/g) ?? [];
    const matched = keywords.filter((kw) => sourceText.includes(kw));
    return matched.length < keywords.length / 2;
  });

  if (ungroundedAssertions.length > 0) {
    signals.push({
      category: "confidence_inflation",
      rule: "Factual assertions grounded in context",
      passed: false,
      score: Math.max(0.3, 1 - ungroundedAssertions.length * 0.3),
      detail: `${String(ungroundedAssertions.length)} definitive factual assertion(s) not clearly grounded in context.`,
      evidence: ungroundedAssertions.slice(0, 3),
    });
  }

  if (signals.length === 0) {
    signals.push({
      category: "confidence_inflation",
      rule: "No confidence inflation",
      passed: true,
      score: 1,
      detail: "No absolute-certainty language or ungrounded definitive assertions detected.",
      evidence: [],
    });
  }

  return signals;
}

// ─── Utilities ─────────────────────────────────────────────────────────────────

function extractSection(content: string, heading: string): string {
  const re = new RegExp(`^#{1,3}\\s+${heading}\\s*$`, "im");
  const match = re.exec(content);
  if (!match) return "";
  const start = match.index + match[0].length;
  const nextHeading = /^#{1,3}\s/m.exec(content.slice(start));
  const end = nextHeading ? start + nextHeading.index : content.length;
  return content.slice(start, end).trim();
}

function normalizeContext(context: string | readonly string[] | undefined): string {
  if (context === undefined) return "";
  if (typeof context === "string") return context;
  return context.join("\n");
}

function avgScore(signals: readonly HallucinationSignal[]): number {
  if (signals.length === 0) return 1;
  return signals.reduce((sum, s) => sum + s.score, 0) / signals.length;
}

function riskLevel(score: number): RiskLevel {
  if (score >= 0.8) return "low";
  if (score >= 0.55) return "medium";
  return "high";
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
