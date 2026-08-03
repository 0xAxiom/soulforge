import { describe, expect, it } from "vitest";
import { compileCodeActProgram, formatCodeActProgram } from "./index.js";

const tools = [
  { name: "fetch_profile", description: "Read a wallet profile", sideEffect: "read" as const },
  { name: "summarize", description: "Summarize a profile", sideEffect: "none" as const },
  { name: "send_report", description: "Send a report", sideEffect: "publish" as const },
];

describe("compileCodeActProgram", () => {
  it("compiles a deterministic multi-tool program with receipts", () => {
    const program = compileCodeActProgram({
      id: "wallet_report",
      description: "Fetch, summarize, and stage a dry-run report.",
      tools,
      steps: [
        {
          id: "fetch",
          tool: "fetch_profile",
          goal: "Load the wallet activity profile",
          input: { wallet: "0xabc" },
          writes: ["profile"],
        },
        {
          id: "summarize",
          tool: "summarize",
          goal: "Compress profile for the operator",
          reads: ["profile"],
          input: { style: "operator_digest" },
          writes: ["digest"],
        },
        {
          id: "stage_report",
          tool: "send_report",
          goal: "Stage the report without publishing",
          reads: ["digest"],
          input: { destination: "telegram", dry_run: true },
          writes: ["report_receipt"],
        },
      ],
    });

    expect(program.ok).toBe(true);
    expect(program.required_tools).toEqual(["fetch_profile", "send_report", "summarize"]);
    expect(program.state_keys_written).toEqual(["digest", "profile", "report_receipt"]);
    expect(program.script).toContain("export async function runCodeAct");
    expect(formatCodeActProgram(program)).toContain("ready");
  });

  it("fails closed on unsafe or impossible step graphs", () => {
    const program = compileCodeActProgram({
      id: "bad_graph",
      description: "Invalid graph",
      tools,
      steps: [
        {
          id: "publish",
          tool: "send_report",
          goal: "Publish before the digest exists",
          reads: ["digest"],
          input: { destination: "x" },
          writes: ["receipt"],
        },
        {
          id: "publish",
          tool: "missing_tool",
          goal: "Duplicate id and unknown tool",
          input: {},
          writes: [],
        },
      ],
    });

    expect(program.ok).toBe(false);
    expect(program.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["read_before_write", "side_effect_without_dry_run", "duplicate_step_id", "unknown_tool", "missing_write_key"]),
    );
  });
});
