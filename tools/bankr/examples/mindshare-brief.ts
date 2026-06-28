import { formatBankrMindshareBrief, rankBankrMindshareTargets } from "../src/mindshare.js";

const brief = rankBankrMindshareTargets(
  [
    {
      project: "Blocktronics B2B",
      handle: "@blocktronicsxyz",
      token: "BNKR",
      text: "Dedicated framework for BANKR derived project owners: enter codes, load overview interface, track metrics and project flow.",
      url: "https://x.com/blocktronicsxyz/status/2070616154498855071",
      surfaces: ["b2b", "integration"]
    },
    {
      project: "Hyro Cloud",
      handle: "@HyroCloud",
      token: "HYRO",
      text: "Cloud runtime that turns any model into an agent with a memory, a rulebook, and a paper trail.",
      url: "https://x.com/HyroCloud/status/2071249379739197532",
      surfaces: ["launch"]
    },
    {
      project: "Litebeam",
      handle: "@Litebeam_xyz",
      token: "LBM",
      text: "Bankr to Virtuals migration debate, reported 6m volume and comparison traffic.",
      volumeUsd: 6_000_000,
      surfaces: ["migration", "community"]
    },
    {
      project: "Agentty",
      handle: "@tryAgentty",
      token: "AGENTTY",
      text: "Agentic Development Environment for developers who want AI coding workflows with more structure, visibility, and control.",
      url: "https://x.com/tryAgentty/status/2070553483460346277",
      surfaces: ["launch"]
    }
  ],
  { now: "2026-06-28T15:20:00.000Z" }
);

console.log(formatBankrMindshareBrief(brief));
