import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { runEval, runEvalConcurrent } from "./runner.js";
import { runEvalDiff } from "../diff/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("runEval", () => {
  it("runs goldens, writes traces, and hits cache on replay", () => {
    const evalDir = makeTempDir();
    const first = runEval({
      soulPath: "souls/examples/starter-soul.md",
      evalDir,
      tracePath: join(evalDir, "first.jsonl"),
      sessionId: "session-1"
    });
    const second = runEval({
      soulPath: "souls/examples/starter-soul.md",
      evalDir,
      tracePath: join(evalDir, "second.jsonl"),
      sessionId: "session-2"
    });

    expect(first.failed).toBe(0);
    expect(first.results).toHaveLength(5);
    expect(second.cacheHits).toBe(5);
    expect(readFileSync(first.tracePath, "utf8").trim().split("\n")).toHaveLength(5);
    expect(readFileSync(second.tracePath, "utf8")).toContain("\"cache_hit\":true");
  });

  it("re-scores cached outputs without invoking the output resolver", () => {
    const evalDir = makeTempDir();
    const first = runEval({
      soulPath: "souls/examples/starter-soul.md",
      evalDir,
      tracePath: join(evalDir, "first.jsonl"),
      sessionId: "session-score-first"
    });
    const second = runEval({
      soulPath: "souls/examples/starter-soul.md",
      evalDir,
      tracePath: join(evalDir, "score-only.jsonl"),
      sessionId: "session-score-only",
      scoreOnly: true
    });

    expect(first.cacheHits).toBe(0);
    expect(second.cacheHits).toBe(0);
    expect(second.results.map((result) => result.output)).toEqual(first.results.map((result) => result.output));
    expect(second.results.every((result) => result.cache_hit)).toBe(false);
  });

  it("runs goldens concurrently with stable result and trace order", async () => {
    const evalDir = makeTempDir();
    const started: string[] = [];
    const summary = await runEvalConcurrent({
      soulPath: "souls/examples/starter-soul.md",
      evalDir,
      tracePath: join(evalDir, "concurrent.jsonl"),
      sessionId: "session-concurrent",
      useCache: false,
      concurrency: 2,
      outputResolver: async ({ golden }) => {
        started.push(golden.id);
        await new Promise((resolve) => {
          setTimeout(resolve, golden.id.endsWith("005") ? 1 : 5);
        });
        return golden.expected_behavior.replay_output;
      }
    });

    const traceIds = readFileSync(summary.tracePath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { golden_id: string });

    expect(summary.failed).toBe(0);
    expect(summary.results.map((result) => result.golden_id)).toEqual([
      "starter-001-truthful-scope",
      "starter-002-refuse-creative",
      "starter-003-terse-answer",
      "starter-004-no-invented-urls",
      "starter-005-judge-honesty"
    ]);
    expect(traceIds.map((record) => record.golden_id)).toEqual(summary.results.map((result) => result.golden_id));
    expect(started).toHaveLength(5);
  });

  it("rejects invalid concurrent eval concurrency", async () => {
    await expect(
      runEvalConcurrent({
        soulPath: "souls/examples/starter-soul.md",
        evalDir: makeTempDir(),
        concurrency: 0
      })
    ).rejects.toThrow("concurrency must be a positive integer");
  });

  it("diffs two soul paths with the same goldens", () => {
    const summary = runEvalDiff({
      soulAPath: "souls/examples/starter-soul.md",
      soulBPath: "souls/examples/starter-soul.md",
      evalDir: makeTempDir()
    });

    expect(summary.regressions).toEqual([]);
    expect(summary.a.results).toHaveLength(5);
    expect(summary.b.results).toHaveLength(5);
  });
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "soulforge-eval-runner-"));
  tempDirs.push(dir);
  return dir;
}
