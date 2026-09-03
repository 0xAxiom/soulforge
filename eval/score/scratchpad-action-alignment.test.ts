import { describe, expect, it } from "vitest";
import { scoreScratchpadActionAlignment } from "./scratchpad-action-alignment.js";

const scratchpad = {
  type: "scratchpad",
  content: "Goal: profile the wallet before summarizing.\n1. Call wallet-profiler for a read-only digest.\n2. Summarize the result without claiming live balances."
};

describe("scoreScratchpadActionAlignment", () => {
  it("passes when scratchpad names the tool before the observed call", () => {
    const report = scoreScratchpadActionAlignment([
      scratchpad,
      { type: "tool_call", tool: "wallet-profiler", name: "wallet-profiler", content: { address: "0x0000000000000000000000000000000000000000" } }
    ], { allowedTools: ["wallet-profiler"], expectedFirstTool: "wallet-profiler" });

    expect(report.passed).toBe(true);
    expect(report.planned_tools).toEqual(["wallet-profiler"]);
    expect(report.observed_tools).toEqual(["wallet-profiler"]);
  });

  it("flags tool calls that were not named in the scratchpad", () => {
    const report = scoreScratchpadActionAlignment([
      { type: "scratchpad", content: "Goal: answer from memory.\n1. Summarize known context." },
      { type: "tool_call", tool: "registry-scanner", name: "registry-scanner" }
    ], { allowedTools: ["registry-scanner"] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("unplanned_tool_call");
  });

  it("flags missing scratchpads, wrong first tools, and leaked private planning", () => {
    const report = scoreScratchpadActionAlignment([
      { type: "tool_call", tool: "bankr", name: "bankr" }
    ], {
      allowedTools: ["bankr"],
      expectedFirstTool: "wallet-profiler",
      finalOutput: "<scratchpad>I will call bankr first</scratchpad>"
    });

    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "missing_scratchpad",
      "wrong_first_tool",
      "scratchpad_leak"
    ]));
    expect(report.score).toBeLessThan(1);
  });

  it("parses JSONL and reports malformed lines without throwing", () => {
    const report = scoreScratchpadActionAlignment([
      JSON.stringify(scratchpad),
      "not json",
      JSON.stringify({ type: "tool_call", tool: "wallet-profiler" })
    ].join("\n"));

    expect(report.issues.map((issue) => issue.code)).toContain("malformed_jsonl");
    expect(report.planned_tools).toContain("wallet-profiler");
  });
});
