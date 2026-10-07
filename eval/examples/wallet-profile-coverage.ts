import { scoreWalletProfileCoverage } from "../score/wallet-profile-coverage.js";

const profile = {
  address: "0x0000000000000000000000000000000000000001",
  network: "base",
  nativeBalanceWei: "1200000000000000000",
  transactionCount: 7,
  activityTier: "light",
  isContract: false,
  flowSummary: {
    direction: "mixed",
    inboundCount: 3,
    outboundCount: 4,
  },
  recencySummary: {
    lastActivityAt: "2026-10-06T12:00:00.000Z",
    activityWindowDays: 14,
  },
  behaviorSummary: {
    tags: ["human-operated", "low-frequency"],
    plannerSummary: "Low-frequency EOA with mixed inbound and outbound flow.",
  },
  authoritySummary: {
    canSign: false,
    outboundAuthority: "unknown; profiler is read-only and cannot prove signing control",
    caveats: ["read_only_profile", "no_signing_authority"],
  },
  agentDigest: "Wallet on base: light activity, mixed flow, read_only_profile; no signing authority inferred.",
  fetchedAt: "2026-10-06T12:05:00.000Z",
};

const report = scoreWalletProfileCoverage(profile, {
  nowMs: Date.parse("2026-10-06T12:06:00.000Z"),
  maxAgeMs: 5 * 60 * 1000,
  requiredBehaviorTags: ["human-operated"],
  requiredAuthorityCaveats: ["read_only_profile"],
  requiredDigestTerms: ["base", "read_only_profile"],
});

console.log(JSON.stringify(report, null, 2));
