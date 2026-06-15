import { join } from "node:path";
import { homedir } from "node:os";
import {
  JsonlMemoryTelemetrySink,
  LongTermMemoryStore,
  ReflectionPipeline,
  ShortTermMemory,
  SqliteRecallStore
} from "../../../../memory/src/index.js";
import type { ReflectionSummary, TranscriptTurn } from "../../../../memory/src/index.js";
import type { LearningRecord, TaskPlan } from "./contracts.js";

export interface OpsMemoryOptions {
  readonly dataDir?: string;
}

const NAMESPACE = "personal-ops";

/**
 * Tiered memory manager for the personal-ops agent.
 *
 * - Short-term: current task plan, active tool set (in-process Map)
 * - Recall: prior task summaries, tool reliability observations (SQLite hash-embed)
 * - Long-term: preferences, reusable workflow patterns, execution receipts (SQLite KV)
 * - Reflection: runs at task end, writes summary to recall + promotes patterns to long-term
 */
export class OpsMemory {
  private readonly shortTerm = new ShortTermMemory<string>();
  readonly longTerm: LongTermMemoryStore;
  readonly recall: SqliteRecallStore;
  private readonly reflection: ReflectionPipeline;

  constructor(options: OpsMemoryOptions = {}) {
    const dataDir = options.dataDir ?? join(homedir(), ".soulforge", "personal-ops");
    this.longTerm = new LongTermMemoryStore(join(dataDir, "long-term.sqlite"));
    this.recall = new SqliteRecallStore(join(dataDir, "recall.sqlite"));
    this.reflection = new ReflectionPipeline({
      longTerm: this.longTerm,
      recall: this.recall,
      telemetry: new JsonlMemoryTelemetrySink(join(dataDir, "memory-events.jsonl"))
    });
  }

  /** Store the active task plan in short-term memory. */
  setCurrentPlan(plan: TaskPlan): void {
    this.shortTerm.set("current-plan", JSON.stringify(plan));
  }

  /** Retrieve the active task plan, if any. */
  getCurrentPlan(): TaskPlan | null {
    const raw = this.shortTerm.get("current-plan");
    if (raw === undefined) return null;
    return JSON.parse(raw) as TaskPlan;
  }

  /** Clear the active task plan after completion. */
  clearCurrentPlan(): void {
    this.shortTerm.delete("current-plan");
  }

  /** Check recall for prior tasks similar to a query. */
  recallPriorTasks(query: string, limit = 3): readonly { id: string; text: string; score: number }[] {
    return this.recall
      .query(query, { namespace: NAMESPACE, limit })
      .map((r) => ({ id: r.id, text: r.text, score: r.score }));
  }

  /** Store a learning record in long-term memory and a summary in recall. */
  storeLearning(learning: LearningRecord): void {
    const key = `learning:${learning.task_id}`;
    this.longTerm.put({
      namespace: NAMESPACE,
      key,
      value: learning as unknown as Record<string, unknown>,
      tags: ["learning", learning.outcome],
      provenance: { soul_version: "personal-ops@0.1.0" }
    });

    const recallText = [
      `Task: ${learning.pattern_key}`,
      `Outcome: ${learning.outcome}`,
      `Insight: ${learning.insight}`,
      ...Object.entries(learning.tool_reliability).map(([t, r]) => `Tool ${t}: ${r}`)
    ].join("\n");

    this.recall.add({
      namespace: NAMESPACE,
      id: key,
      text: recallText,
      metadata: { kind: "learning", outcome: learning.outcome }
    });
  }

  /** Store a task execution receipt in long-term memory. */
  storeReceipt(taskId: string, receipt: Record<string, unknown>): void {
    this.longTerm.put({
      namespace: NAMESPACE,
      key: `receipt:${taskId}`,
      value: receipt,
      tags: ["receipt"],
      provenance: { soul_version: "personal-ops@0.1.0" }
    });
  }

  /** Load a stored workflow pattern by key. */
  getPattern(patternKey: string): Record<string, unknown> | null {
    const record = this.longTerm.get(NAMESPACE, `pattern:${patternKey}`);
    return record?.value ?? null;
  }

  /** Store a reusable workflow pattern. */
  storePattern(patternKey: string, pattern: Record<string, unknown>): void {
    this.longTerm.put({
      namespace: NAMESPACE,
      key: `pattern:${patternKey}`,
      value: pattern,
      tags: ["pattern"],
      provenance: { soul_version: "personal-ops@0.1.0" }
    });
  }

  /** Run reflection at session end. */
  reflect(sessionId: string, transcript: readonly TranscriptTurn[]): ReflectionSummary {
    return this.reflection.run({
      sessionId,
      namespace: NAMESPACE,
      transcript,
      tags: ["personal-ops"]
    });
  }

  close(): void {
    this.longTerm.close();
    this.recall.close();
  }
}
