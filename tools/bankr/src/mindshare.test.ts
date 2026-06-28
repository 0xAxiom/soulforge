import { describe, expect, it } from "vitest";
import { formatBankrMindshareBrief, rankBankrMindshareTargets } from "./mindshare.js";

describe("Bankr mindshare intelligence", () => {
  it("ranks operator dashboards and agent-runtime launches above low-signal launches", () => {
    const brief = rankBankrMindshareTargets(
      [
        {
          project: "Blocktronics B2B",
          handle: "@blocktronicsxyz",
          token: "BNKR",
          text: "B2B framework for BANKR ecosystem project owners: codes, overview interface, metrics, and project flow.",
          surfaces: ["b2b", "integration"],
          url: "https://x.com/blocktronicsxyz/status/2070616154498855071"
        },
        {
          project: "Hyro Cloud",
          handle: "@HyroCloud",
          token: "HYRO",
          text: "A cloud runtime that turns any model into an agent with a memory, a rulebook, and a paper trail.",
          surfaces: ["launch"],
          url: "https://x.com/HyroCloud/status/2071249379739197532"
        },
        {
          project: "Generic launch",
          handle: "@generic",
          token: "GEN",
          text: "Live on Bankr. Follow back please.",
          surfaces: ["launch"]
        }
      ],
      { now: "2026-06-28T15:20:00.000Z", maxTargets: 2 }
    );

    expect(brief.targets).toHaveLength(2);
    expect(brief.targets[0]?.project).toBe("Blocktronics B2B");
    expect(brief.targets[0]?.stealAngle).toContain("operator-dashboard");
    expect(brief.targets[1]?.project).toBe("Hyro Cloud");
    expect(brief.targets[1]?.reasons).toContain("agent utility overlaps SoulForge/Tool Pass positioning");
  });

  it("suppresses scam-risk targets instead of amplifying them", () => {
    const brief = rankBankrMindshareTargets([
      {
        project: "Vanished Dev",
        text: "project launched on Bankr, dev collected fees, deleted posts and disappeared",
        surfaces: ["launch", "scam-risk"]
      }
    ]);

    expect(brief.targets).toHaveLength(1);
    expect(brief.targets[0]?.score).toBeLessThan(20);
    expect(brief.targets[0]?.replyHook).toContain("do not dunk");
  });

  it("formats an operator-ready brief", () => {
    const brief = rankBankrMindshareTargets([
      {
        project: "Litebeam",
        handle: "@Litebeam_xyz",
        token: "LBM",
        text: "migrating from Bankr to Virtuals, smashed 6m volume",
        volumeUsd: 6_000_000,
        surfaces: ["migration", "community"]
      }
    ]);

    const formatted = formatBankrMindshareBrief(brief);
    expect(formatted).toContain("Bankr mindshare brief");
    expect(formatted).toContain("Bankr vs Virtuals");
    expect(formatted).toContain("@Litebeam_xyz / LBM");
  });
});
