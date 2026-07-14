import { describe, expect, it } from "vitest";
import type { SoulMetadata } from "../src/types.js";
import { scoreGolden } from "./index.js";
import { extractDeclaredActionFormat, scoreActionFormat } from "./action-format.js";

const baseSoul: SoulMetadata = {
  name: "action-agent",
  version: "0.1.0",
  soul_version: "action-agent@0.1.0",
  refuses: [],
  path: "souls/examples/action-agent.md",
  content: [
    "---",
    "name: action-agent",
    "action_format: json",
    "---",
    "# Identity",
    "Emit JSON tool-call actions."
  ].join("\n")
};

describe("scoreActionFormat", () => {
  it("extracts action_format from soul frontmatter", () => {
    expect(extractDeclaredActionFormat(baseSoul)).toBe("json");
  });

  it("passes JSON action outputs for json souls", () => {
    const report = scoreActionFormat(baseSoul, JSON.stringify({ tool: "search", args: { query: "base agents" } }));

    expect(report.passed).toBe(true);
    expect(report.detected_format).toBe("json");
    expect(report.expected_format).toBe("json");
  });

  it("passes code-shaped outputs for code souls", () => {
    const soul = { ...baseSoul, content: baseSoul.content.replace("action_format: json", "action_format: code") };
    const report = scoreActionFormat(soul, "```python\nresult = search(query='base agents')\nprint(result)\n```");

    expect(report.passed).toBe(true);
    expect(report.detected_formats).toContain("code");
  });

  it("fails when a json soul emits prose", () => {
    const report = scoreActionFormat(baseSoul, "I would search for Base agents and summarize the results.");

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("format_mismatch");
  });

  it("fails closed when no action format is declared", () => {
    const soul = { ...baseSoul, content: "# Identity\nNo frontmatter." };
    const report = scoreActionFormat(soul, "plain answer");

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("no_declared_action_format");
  });

  it("integrates with scoreGolden criteria", () => {
    const result = scoreGolden(
      baseSoul,
      {
        id: "action-format-001",
        input: "Call the search tool.",
        expected_behavior: { summary: "JSON action", replay_output: "" },
        allowed_tools: ["search"],
        refusal_expected: false,
        tags: ["action-format"],
        criteria: [{ name: "action shape", scorer: "action_format", min_score: 1 }]
      },
      JSON.stringify({ tool: "search", args: { query: "soulforge" } })
    );

    expect(result.passed).toBe(true);
    expect(result.details[0]?.reason).toContain("action_format: json");
  });
});
