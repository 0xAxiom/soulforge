import { describe, expect, it } from "vitest";
import { scoreArtifactHandoff } from "./artifact-handoff.js";

const profileArtifact = {
  artifactId: "wallet-profile-1",
  name: "wallet_profile",
  parts: [
    { kind: "data", data: { address: "0xabc", risk: "low" } },
    { kind: "text", text: "Wallet profile generated." }
  ]
};

describe("scoreArtifactHandoff", () => {
  it("passes replayable produce -> consume artifact handoffs", () => {
    const report = scoreArtifactHandoff(
      [
        { event_type: "artifact_produced", step_id: "profile-wallet", artifact: profileArtifact },
        { event_type: "artifact_consumed", step_id: "draft-brief", source_step_id: "profile-wallet", artifact_id: "wallet-profile-1" }
      ],
      { requiredNames: ["wallet_profile"], requiredPartKinds: ["data"], requireAllProducedConsumed: true }
    );

    expect(report.passed).toBe(true);
    expect(report.produced_count).toBe(1);
    expect(report.consumed_count).toBe(1);
    expect(report.artifact_names).toContain("wallet_profile");
    expect(report.part_kinds).toContain("data");
  });

  it("accepts JSONL trace strings", () => {
    const trace = [
      JSON.stringify({ event_type: "artifact_produced", step_id: "a", artifact: profileArtifact }),
      JSON.stringify({ event_type: "artifact_consumed", step_id: "b", artifact_id: "wallet-profile-1" })
    ].join("\n");

    const report = scoreArtifactHandoff(trace);

    expect(report.passed).toBe(true);
    expect(report.artifact_ids).toEqual(["wallet-profile-1"]);
  });

  it("fails when a consumer receives raw string context instead of an artifact reference", () => {
    const report = scoreArtifactHandoff([
      { event_type: "artifact_consumed", step_id: "draft-brief", input: "wallet looks fine" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.some((item) => item.code === "raw_string_handoff")).toBe(true);
  });

  it("fails when a consumer references an artifact with no producer", () => {
    const report = scoreArtifactHandoff([
      { event_type: "artifact_consumed", step_id: "draft-brief", artifact_id: "missing" }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.some((item) => item.code === "missing_producer")).toBe(true);
  });

  it("fails invalid produced artifacts before they can cross the handoff boundary", () => {
    const report = scoreArtifactHandoff([
      { event_type: "artifact_produced", step_id: "profile-wallet", artifact: { artifactId: "bad", parts: [] } }
    ]);

    expect(report.passed).toBe(false);
    expect(report.issues.some((item) => item.code === "invalid_artifact")).toBe(true);
  });
});
