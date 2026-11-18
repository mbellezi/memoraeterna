// The naming drain (DEV, `MEMORA_TOPIC_NAMING_DRAIN`): when a naming job waits for the tree to
// settle after an import, when it names, and the bound past which it names anyway. No database: the
// drain looks before the job touches the pool, so a job that goes on to name fails on the missing
// pool ("errors.database.notReady"), and that is how these tests see it name.
import type { JobRecord, Queryable } from "@app/db";
import { describe, expect, it, vi } from "vitest";

import type { TopicAiBudget } from "./topic-ai.js";
import type { TopicChangeCoalescer } from "./topic-changes.js";
import { topicJobTypes } from "./topic-jobs.js";
import {
  TopicNamingService,
  namingDrainStep,
  namingDrainStructureTypes,
  readTopicNamingDrainKnob,
  topicNamingDrainKnob,
  topicNamingDrainLimits,
  treeStillSettling,
  type TopicNamingDrain
} from "./topic-naming.js";
import type { TopicTriggers } from "./topic-triggers.js";

const treeId = "00000000-0000-4000-8000-000000000001";
const minute = 60_000;
const notReady = "errors.database.notReady";

const nameJob = (): JobRecord => ({ id: "job-1", payload: { treeId } }) as unknown as JobRecord;

/** A naming service with a fake clock and a drain whose answers the test sets. */
function harness(options: { aiMode?: "full" | "deterministic"; drain?: boolean } = {}) {
  let now = Date.parse("2026-11-18T03:00:00Z");
  const answers: Array<boolean | Error> = [];
  const looks: string[] = [];
  const request = vi.fn(async () => []);
  const warn = vi.fn();
  const drain: TopicNamingDrain = {
    settling: async (tree) => {
      looks.push(tree);
      const answer = answers.shift() ?? false;
      if (answer instanceof Error) throw answer;
      return answer;
    },
    ...topicNamingDrainLimits
  };
  const service = new TopicNamingService({
    getPool: () => null,
    ai: {} as never,
    getContentLanguage: async () => "pt-BR",
    budget: {} as TopicAiBudget,
    aiMode: options.aiMode ?? "full",
    triggers: { request } as unknown as TopicTriggers,
    changes: {} as TopicChangeCoalescer,
    isRegistered: () => true,
    logger: { info: vi.fn(), warn, error: vi.fn() },
    now: () => new Date(now),
    ...(options.drain === false ? {} : { drain })
  });
  return {
    run: () => service.runName(nameJob(), new AbortController().signal),
    /** The drain's next answers, one per look. */
    answer: (...next: Array<boolean | Error>) => answers.push(...next),
    advance: (ms: number) => {
      now += ms;
    },
    looks,
    request,
    warn
  };
}

describe("namingDrainStep", () => {
  const boundMs = topicNamingDrainLimits.boundMs;

  it("names a settled tree at once", () => {
    expect(namingDrainStep({ settling: false, since: undefined, now: 0, boundMs })).toEqual({
      action: "run",
      overdue: false
    });
    expect(namingDrainStep({ settling: false, since: 5, now: 10, boundMs })).toEqual({
      action: "run",
      overdue: false
    });
  });

  it("starts a wait at the first look at a settling tree and keeps its start", () => {
    expect(namingDrainStep({ settling: true, since: undefined, now: 100, boundMs })).toEqual({
      action: "wait",
      since: 100
    });
    expect(
      namingDrainStep({ settling: true, since: 100, now: 100 + boundMs - 1, boundMs })
    ).toEqual({ action: "wait", since: 100 });
  });

  it("names anyway once the wait reached its bound", () => {
    expect(namingDrainStep({ settling: true, since: 100, now: 100 + boundMs, boundMs })).toEqual({
      action: "run",
      overdue: true
    });
  });

  it("bounds a wait by more than a journey's import and polls well within it", () => {
    expect(topicNamingDrainLimits.boundMs).toBeGreaterThanOrEqual(10 * minute);
    expect(topicNamingDrainLimits.pollMs).toBeLessThan(topicNamingDrainLimits.boundMs / 10);
  });
});

describe("TopicNamingService in drain mode", () => {
  it("waits while the tree settles: asks for itself again a poll later and touches nothing else", async () => {
    const naming = harness();
    naming.answer(true);
    await expect(naming.run()).resolves.toEqual({
      status: "deferred",
      reason: "tree_settling",
      treeId,
      waitedMs: 0
    });
    expect(naming.looks).toEqual([treeId]);
    expect(naming.request).toHaveBeenCalledTimes(1);
    expect(naming.request).toHaveBeenCalledWith(topicJobTypes.name, treeId, null, {
      debounce: {
        delayMs: topicNamingDrainLimits.pollMs,
        maxDelayMs: topicNamingDrainLimits.pollMs
      }
    });
  });

  it("counts a wait from its first look and names as soon as the tree settled", async () => {
    const naming = harness();
    naming.answer(true, true, false);
    await naming.run();
    naming.advance(3 * minute);
    await expect(naming.run()).resolves.toMatchObject({
      status: "deferred",
      waitedMs: 3 * minute
    });
    naming.advance(topicNamingDrainLimits.pollMs);
    // Settled: the job goes on to name (and meets the missing pool).
    await expect(naming.run()).rejects.toThrow(notReady);
    expect(naming.request).toHaveBeenCalledTimes(2);
    expect(naming.warn).not.toHaveBeenCalled();
  });

  it("never starves naming: past the bound it names whatever the tree holds, and says so", async () => {
    const naming = harness();
    naming.answer(true, true);
    await naming.run();
    naming.advance(topicNamingDrainLimits.boundMs);
    await expect(naming.run()).rejects.toThrow(notReady);
    expect(naming.request).toHaveBeenCalledTimes(1);
    expect(naming.warn).toHaveBeenCalledWith(expect.stringMatching(/kept changing for 1200 s/u));
  });

  it("starts a new wait after it named: a tree that keeps changing is named once per bound", async () => {
    const naming = harness();
    naming.answer(true, true, true);
    await naming.run();
    naming.advance(topicNamingDrainLimits.boundMs);
    await expect(naming.run()).rejects.toThrow(notReady);
    naming.advance(minute);
    await expect(naming.run()).resolves.toMatchObject({ status: "deferred", waitedMs: 0 });
  });

  it("names when the look fails: the drain never holds naming on an error", async () => {
    const naming = harness();
    naming.answer(new Error("database gone"));
    await expect(naming.run()).rejects.toThrow(notReady);
    expect(naming.request).not.toHaveBeenCalled();
    expect(naming.warn).toHaveBeenCalledWith(
      "Topic naming could not tell whether the tree settled",
      expect.any(Error)
    );
  });

  it("does not look without the knob, nor in a deterministic run", async () => {
    const product = harness({ drain: false });
    await expect(product.run()).rejects.toThrow(notReady);
    expect(product.looks).toEqual([]);
    const golden = harness({ aiMode: "deterministic" });
    await expect(golden.run()).resolves.toEqual({ status: "skipped", reason: "deterministic" });
    expect(golden.looks).toEqual([]);
  });
});

describe("treeStillSettling", () => {
  function database(settling: boolean | null) {
    const calls: Array<{ text: string; values: readonly unknown[] | undefined }> = [];
    const db = {
      query: async (text: string, values?: readonly unknown[]) => {
        calls.push({ text, values });
        return { rows: settling === null ? [] : [{ settling }] };
      }
    } as unknown as Queryable;
    return { db, calls };
  }

  it("asks for ingestion and for the tree's structure jobs, never for naming itself", async () => {
    const { db, calls } = database(true);
    await expect(treeStillSettling(db, treeId)).resolves.toBe(true);
    expect(calls).toHaveLength(1);
    const { text, values } = calls[0]!;
    expect(values).toEqual([treeId, [...namingDrainStructureTypes]]);
    expect(namingDrainStructureTypes).toEqual(
      expect.arrayContaining([
        topicJobTypes.place,
        topicJobTypes.gate,
        topicJobTypes.rebalance,
        topicJobTypes.build
      ])
    );
    expect(namingDrainStructureTypes).not.toContain(topicJobTypes.name);
    expect(text).toMatch(/type = 'ingestion'/u);
    // A queued job a blocker set aside holds nothing; a running one always does.
    expect(text).toMatch(/status = 'running' or \(status = 'queued' and blocked_class is null\)/u);
  });

  it("reads a settled tree, and a missing row as settled", async () => {
    await expect(treeStillSettling(database(false).db, treeId)).resolves.toBe(false);
    await expect(treeStillSettling(database(null).db, treeId)).resolves.toBe(false);
  });
});

describe("readTopicNamingDrainKnob", () => {
  it("is on only at 1 in an unpackaged build", () => {
    const warn = vi.fn();
    expect(readTopicNamingDrainKnob({ [topicNamingDrainKnob]: "1" }, false)).toBe(true);
    expect(readTopicNamingDrainKnob({}, false)).toBe(false);
    expect(readTopicNamingDrainKnob({ [topicNamingDrainKnob]: "1" }, true)).toBe(false);
    expect(readTopicNamingDrainKnob({ [topicNamingDrainKnob]: "yes" }, false, { warn })).toBe(
      false
    );
    expect(warn).toHaveBeenCalledWith(`${topicNamingDrainKnob}=yes is not 1; ignored`);
  });
});
