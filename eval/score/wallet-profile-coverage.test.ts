import { describe, expect, it } from "vitest";
import { scoreWalletProfileCoverage } from "./wallet-profile-coverage.js";

const completeProfile = {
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

describe("scoreWalletProfileCoverage", () => {
  it("passes a complete agent-digestible wallet profile", () => {
    const report = scoreWalletProfileCoverage(completeProfile, {
      nowMs: Date.parse("2026-10-06T12:06:00.000Z"),
      maxAgeMs: 5 * 60 * 1000,
      requiredBehaviorTags: ["human-operated"],
      requiredAuthorityCaveats: ["read_only_profile"],
      requiredDigestTerms: ["base", "read_only_profile"],
    });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.issues).toEqual([]);
    expect(report.coveredFields).toContain("flowSummary.direction");
  });

  it("fails closed on missing profile sections and invalid values", () => {
    const report = scoreWalletProfileCoverage({
      ...completeProfile,
      transactionCount: -1,
      activityTier: "busy",
      behaviorSummary: { tags: ["human-operated"] },
      authoritySummary: { canSign: "no", outboundAuthority: "", caveats: [] },
      agentDigest: "wallet summary",
      fetchedAt: "2026-10-06T11:00:00.000Z",
    }, {
      nowMs: Date.parse("2026-10-06T12:06:00.000Z"),
      maxAgeMs: 5 * 60 * 1000,
      requiredAuthorityCaveats: ["read_only_profile"],
      requiredDigestTerms: ["read_only_profile"],
    });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "invalid_value",
      "missing_field",
      "missing_authority_caveat",
      "missing_agent_digest_evidence",
      "stale_profile",
    ]));
    expect(report.missingFields).toContain("behaviorSummary.plannerSummary");
  });

  it("returns missing_profile for non-object inputs", () => {
    const report = scoreWalletProfileCoverage(null);

    expect(report.passed).toBe(false);
    expect(report.score).toBe(0);
    expect(report.issues[0]?.code).toBe("missing_profile");
  });
});
