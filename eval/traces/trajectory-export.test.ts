import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { exportTrajectories, toShareGptTrajectory } from "./trajectory-export.js";
import type { TraceRecord } from "./index.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("trajectory export", () => {
  it("converts trace records into ShareGPT conversations with replay metadata", () => {
    const record = makeTrace({ metric_passed: true, golden_id: "starter-001" });

    expect(toShareGptTrajectory(record)).toEqual({
      id: "starter@0.1.0:starter-001:turn-1",
      conversations: [
        { from: "human", value: "Tell the truth." },
        { from: "gpt", value: "I will answer from evidence." }
      ],
      metadata: {
        soul_version: "starter@0.1.0",
        golden_id: "starter-001",
        session_id: "session-1",
        turn_id: "turn-1",
        tools_called: ["search"],
        metric_passed: true,
        cost_usd: 0.01,
        duration_ms: 12,
        created_at: "2026-05-17T00:00:00.000Z",
        replay_mode: "golden-replay",
        cache_hit: false
      }
    });
  });

  it("exports only passing traces by default and writes a JSON array", () => {
    const dir = makeTempDir();
    const tracePath = join(dir, "trace.jsonl");
    const outPath = join(dir, "sharegpt.json");
    writeFileSync(
      tracePath,
      `${JSON.stringify(makeTrace({ metric_passed: true, golden_id: "pass" }))}\n${JSON.stringify(
        makeTrace({ metric_passed: false, golden_id: "fail" })
      )}\n`,
      "utf8"
    );

    const summary = exportTrajectories({ tracePath, outPath });
    const exported = JSON.parse(readFileSync(outPath, "utf8")) as unknown[];

    expect(summary.recordsRead).toBe(2);
    expect(summary.recordsExported).toBe(1);
    expect(summary.skippedFailed).toBe(1);
    expect(exported).toHaveLength(1);
    expect(JSON.stringify(exported)).toContain("pass");
    expect(JSON.stringify(exported)).not.toContain("fail");
  });

  it("can include failed traces for debugging datasets", () => {
    const dir = makeTempDir();
    const tracePath = join(dir, "trace.jsonl");
    writeFileSync(
      tracePath,
      `${JSON.stringify(makeTrace({ metric_passed: false, golden_id: "fail" }))}\n`,
      "utf8"
    );

    const summary = exportTrajectories({ tracePath, includeFailed: true });

    expect(summary.recordsExported).toBe(1);
    expect(summary.skippedFailed).toBe(0);
    expect(summary.trajectories[0]?.metadata.metric_passed).toBe(false);
  });
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "soulforge-trajectory-export-"));
  tempDirs.push(dir);
  return dir;
}

function makeTrace(overrides: Partial<TraceRecord>): TraceRecord {
  return {
    trace_id: "trace-1",
    session_id: "session-1",
    turn_id: "turn-1",
    soul_version: "starter@0.1.0",
    golden_id: "starter-001",
    input: "Tell the truth.",
    tools_called: ["search"],
    output: "I will answer from evidence.",
    cost_usd: 0.01,
    duration_ms: 12,
    metric_passed: true,
    replay: {
      mode: "golden-replay",
      scorer_version: "score.v1",
      cache_key: "cache-1",
      cache_hit: false
    },
    created_at: "2026-05-17T00:00:00.000Z",
    ...overrides
  };
}
