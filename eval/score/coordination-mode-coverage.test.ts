import { describe, expect, it } from "vitest";
import { scoreCoordinationModeCoverage } from "./coordination-mode-coverage.js";

describe("scoreCoordinationModeCoverage", () => {
  it("passes when a broadcast mode is declared before pub-sub dispatch", () => {
    const report = scoreCoordinationModeCoverage([
      { type: "coordination_mode_declared", mode: "broadcast", participants: ["extractor", "summarizer"] },
      { type: "publish", coordination_mode: "broadcast", topic: "document.extracted", targets: ["summarizer"] }
    ], { expectedModes: ["broadcast"] });

    expect(report.passed).toBe(true);
    expect(report.score).toBe(1);
    expect(report.declared_mode_count).toBe(1);
    expect(report.dispatch_event_count).toBe(1);
    expect(report.issues).toHaveLength(0);
  });

  it("requires selector receipts for selector-driven dispatch", () => {
    const report = scoreCoordinationModeCoverage([
      { kind: "team_mode", mode: "selector", participants: ["researcher", "critic"] },
      { kind: "speaker_selected", mode: "selector", target: "critic" }
    ], { expectedModes: ["selector"] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_selector_receipt");
  });

  it("fails when dispatch happens before the coordination mode is declared", () => {
    const report = scoreCoordinationModeCoverage([
      { event: "handoff", mode: "point-to-point", target: "wallet-analyst" }
    ], { expectedModes: ["point_to_point"] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("undeclared_dispatch_mode");
  });

  it("requires graph edge evidence for graph coordination", () => {
    const report = scoreCoordinationModeCoverage([
      { type: "coordination_mode", mode: "graph", participants: ["fetch", "draft"] },
      { type: "dispatch", mode: "graph", participants: ["fetch", "draft"] }
    ], { expectedModes: ["graph"] });

    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("missing_graph_edge_evidence");
  });

  it("accepts JSONL traces and flags malformed lines", () => {
    const jsonl = [
      JSON.stringify({ type: "coordination_mode", mode: "round_robin", participants: ["a", "b"] }),
      "not json"
    ].join("\n");

    const report = scoreCoordinationModeCoverage(jsonl, { expectedModes: ["round_robin"] });

    expect(report.passed).toBe(false);
    expect(report.signals[0]?.passed).toBe(true);
    expect(report.issues.some((issue) => issue.code === "malformed_jsonl")).toBe(true);
  });

  it("rejects invalid expected mode declarations", () => {
    expect(() => scoreCoordinationModeCoverage([], { expectedModes: [{ mode: "broadcast", minEvents: 0 }] })).toThrow(/positive integer/);
    expect(() => scoreCoordinationModeCoverage([], { expectedModes: ["broadcast", "broadcast"] })).toThrow(/duplicated/);
  });
});
