import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PersonalOpsAgent } from "./agent.js";

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "personal-ops-test-"));
}

describe("PersonalOpsAgent", () => {
  const tempDirs: string[] = [];

  function createAgent(): { agent: PersonalOpsAgent; dataDir: string; checkpointDir: string } {
    const dataDir = makeTempDir();
    const checkpointDir = makeTempDir();
    tempDirs.push(dataDir, checkpointDir);
    return {
      agent: new PersonalOpsAgent({ dataDir, checkpointDir }),
      dataDir,
      checkpointDir
    };
  }

  afterEach(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it("completes a basic task through the full lifecycle", async () => {
    const { agent } = createAgent();
    try {
      const report = await agent.run({
        task: "Check the health status of deployed endpoints",
        dry_run: false
      });

      expect(report.task_id).toMatch(/^task-/);
      expect(report.status).toBe("completed");
      expect(report.steps_completed).toBe(3);
      expect(report.steps_total).toBe(3);
      expect(report.eval_score).toBeGreaterThan(0);
      expect(report.learnings_stored).toBe(1);
      expect(report.resumed).toBe(false);
      expect(report.duration_ms).toBeGreaterThan(0);
    } finally {
      agent.close();
    }
  });

  it("returns plan without executing in dry-run mode", async () => {
    const { agent } = createAgent();
    try {
      const report = await agent.run({
        task: "Deploy updated burn stats endpoint",
        dry_run: true
      });

      expect(report.status).toBe("completed");
      expect(report.steps_completed).toBe(0);
      expect(report.steps_total).toBe(3);
    } finally {
      agent.close();
    }
  });

  it("validates task input", async () => {
    const { agent } = createAgent();
    try {
      await expect(
        agent.run({ task: "", dry_run: false })
      ).rejects.toThrow();
    } finally {
      agent.close();
    }
  });

  it("stores learnings that can be recalled in subsequent runs", async () => {
    const { agent } = createAgent();
    try {
      // First run
      await agent.run({ task: "Verify tool health", dry_run: false });

      // Second run with similar task should find prior recall
      const report2 = await agent.run({
        task: "Verify tool health for production endpoints",
        dry_run: false
      });

      expect(report2.status).toBe("completed");
      expect(report2.learnings_stored).toBe(1);
    } finally {
      agent.close();
    }
  });
});
