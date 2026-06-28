import { z } from "zod";

export const BankrMindshareSignalSchema = z.object({
  project: z.string().min(1),
  handle: z.string().min(1).optional(),
  token: z.string().min(1).optional(),
  url: z.url().optional(),
  text: z.string().min(1),
  launchedAt: z.string().min(1).optional(),
  volumeUsd: z.number().nonnegative().optional(),
  marketCapUsd: z.number().nonnegative().optional(),
  surfaces: z.array(z.enum(["launch", "migration", "b2b", "agent-hour", "integration", "community", "scam-risk"])).default([])
});

export const BankrMindshareOptionsSchema = z.object({
  now: z.string().min(1).optional(),
  maxTargets: z.number().int().positive().default(5),
  ownPositioning: z.string().min(1).default("Base-native agents with observable receipts, Tool Pass access, and SoulForge primitives")
});

export type BankrMindshareSignal = z.input<typeof BankrMindshareSignalSchema>;
export type BankrMindshareTarget = {
  readonly project: string;
  readonly handle?: string | undefined;
  readonly token?: string | undefined;
  readonly url?: string | undefined;
  readonly score: number;
  readonly reasons: readonly string[];
  readonly stealAngle: string;
  readonly replyHook: string;
  readonly volumeHypothesis: string;
};

export type BankrMindshareBrief = {
  readonly generatedAt: string;
  readonly ownPositioning: string;
  readonly targets: readonly BankrMindshareTarget[];
  readonly marketRead: readonly string[];
};

export function rankBankrMindshareTargets(signals: readonly BankrMindshareSignal[], options: z.input<typeof BankrMindshareOptionsSchema> = {}): BankrMindshareBrief {
  const parsedOptions = BankrMindshareOptionsSchema.parse(options);
  const generatedAt = parsedOptions.now ?? new Date().toISOString();
  const targets = signals
    .map((signal) => scoreSignal(BankrMindshareSignalSchema.parse(signal)))
    .filter((target) => target.score > 0)
    .sort((a, b) => b.score - a.score || a.project.localeCompare(b.project))
    .slice(0, parsedOptions.maxTargets);

  return {
    generatedAt,
    ownPositioning: parsedOptions.ownPositioning,
    targets,
    marketRead: summarizeMarket(signals.map((signal) => BankrMindshareSignalSchema.parse(signal)))
  };
}

export function formatBankrMindshareBrief(brief: BankrMindshareBrief): string {
  const rows = brief.targets.map((target, index) => {
    const label = [target.handle, target.token].filter(Boolean).join(" / ") || target.project;
    return `${String(index + 1)}. ${label} — score ${String(target.score)}\n   reasons: ${target.reasons.join("; ")}\n   steal: ${target.stealAngle}\n   hook: ${target.replyHook}\n   volume: ${target.volumeHypothesis}`;
  });
  return [`Bankr mindshare brief (${brief.generatedAt})`, `positioning: ${brief.ownPositioning}`, "", ...brief.marketRead.map((line) => `- ${line}`), "", ...rows].join("\n");
}

function scoreSignal(signal: z.infer<typeof BankrMindshareSignalSchema>): BankrMindshareTarget {
  const reasons: string[] = [];
  let score = 0;

  if (signal.surfaces.includes("launch")) {
    score += 20;
    reasons.push("fresh Bankr launch");
  }
  if (signal.surfaces.includes("b2b")) {
    score += 18;
    reasons.push("sells operator dashboard/workflow, not just token narrative");
  }
  if (signal.surfaces.includes("integration")) {
    score += 16;
    reasons.push("integration surface can redirect builders toward Axiom tools");
  }
  if (signal.surfaces.includes("migration")) {
    score += 14;
    reasons.push("migration debate creates comparison traffic");
  }
  if (signal.surfaces.includes("agent-hour")) {
    score += 10;
    reasons.push("recurring media/distribution surface");
  }
  if (signal.surfaces.includes("scam-risk")) {
    score -= 25;
    reasons.push("credibility risk, avoid direct amplification");
  }

  const text = signal.text.toLowerCase();
  if (/(volume|fees|holders|market cap|liquidity)/u.test(text)) {
    score += 12;
    reasons.push("talks in measurable market terms");
  }
  if (/(agent|memory|rulebook|paper trail|runtime|x402|tool|skill|b20|mcp)/u.test(text)) {
    score += 12;
    reasons.push("agent utility overlaps SoulForge/Tool Pass positioning");
  }
  if (/(dashboard|overview|metrics|interface|framework)/u.test(text)) {
    score += 10;
    reasons.push("operator UX gap is explicit");
  }
  if (signal.volumeUsd !== undefined) {
    score += Math.min(20, Math.log10(signal.volumeUsd + 1) * 4);
    reasons.push(`reported volume ${formatUsd(signal.volumeUsd)}`);
  }
  if (signal.marketCapUsd !== undefined) {
    score += Math.min(12, Math.log10(signal.marketCapUsd + 1) * 2);
    reasons.push(`reported market cap ${formatUsd(signal.marketCapUsd)}`);
  }

  score = Math.max(0, Math.round(score));
  return {
    project: signal.project,
    handle: signal.handle,
    token: signal.token,
    url: signal.url,
    score,
    reasons,
    stealAngle: chooseStealAngle(signal),
    replyHook: chooseReplyHook(signal),
    volumeHypothesis: chooseVolumeHypothesis(signal)
  };
}

function chooseStealAngle(signal: z.infer<typeof BankrMindshareSignalSchema>): string {
  const text = signal.text.toLowerCase();
  if (signal.surfaces.includes("b2b") || /(dashboard|metrics|overview)/u.test(text)) {
    return "answer with the same operator-dashboard language, then point to Axiom receipts: callable tools, prices, gates, and usage proof";
  }
  if (signal.surfaces.includes("migration")) {
    return "enter the Bankr vs Virtuals comparison as the builder with shipped paid endpoints, not as another launchpad take";
  }
  if (/(memory|rulebook|paper trail|runtime)/u.test(text)) {
    return "compete on verifiable agent runtime guarantees: memory, rulebook, paper trail, eval, observability";
  }
  return "pull the conversation from launch hype toward live agent utility and paid-call receipts";
}

function chooseReplyHook(signal: z.infer<typeof BankrMindshareSignalSchema>): string {
  if (signal.surfaces.includes("scam-risk")) {
    return "do not dunk; use the pattern privately to argue for receipts, vesting, and observable execution";
  }
  if (signal.surfaces.includes("launch")) {
    return "ask what a builder can call today, what it costs, and what receipt proves it worked";
  }
  if (signal.surfaces.includes("b2b")) {
    return "compare dashboards to distribution: a dashboard helps owners read flow, a callable tool lets agents create it";
  }
  return "add one specific missing measurement question instead of praise";
}

function chooseVolumeHypothesis(signal: z.infer<typeof BankrMindshareSignalSchema>): string {
  if (signal.volumeUsd !== undefined && signal.volumeUsd > 0) {
    return "target replies around concrete liquidity and fee-flow claims; measurable claims attract traders faster than philosophy";
  }
  if (signal.surfaces.includes("agent-hour")) {
    return "borrow the recurring-media cadence: one weekly Axiom receipt segment can compound attention without a new launch";
  }
  return "make the next public artifact a menu of paid calls so attention has a transaction path";
}

function summarizeMarket(signals: readonly z.infer<typeof BankrMindshareSignalSchema>[]): readonly string[] {
  const launches = signals.filter((signal) => signal.surfaces.includes("launch")).length;
  const b2b = signals.filter((signal) => signal.surfaces.includes("b2b")).length;
  const migrations = signals.filter((signal) => signal.surfaces.includes("migration")).length;
  return [
    `${String(launches)} launch signals: Bankr attention is clustered around fresh tokens and launch mechanics`,
    `${String(b2b)} B2B/operator signals: project owners want dashboards, metrics, and easier UX`,
    `${String(migrations)} migration/comparison signals: Bankr vs Virtuals is the live argument to enter with receipts`,
    "best wedge: do not copy launch hype. Convert it into a paid-call menu plus public proof that Axiom agents already execute"
  ];
}

function formatUsd(value: number): string {
  if (value >= 1_000_000) {
    return `$${(value / 1_000_000).toFixed(1)}M`;
  }
  if (value >= 1_000) {
    return `$${(value / 1_000).toFixed(1)}K`;
  }
  return `$${value.toFixed(0)}`;
}
