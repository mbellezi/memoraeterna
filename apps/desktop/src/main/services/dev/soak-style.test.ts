import type { TopicShape } from "@app/domain";
import { describe, expect, it, vi } from "vitest";

import { SoakActionFailure } from "./soak-driver.js";
import {
  createStylePorts,
  endStateOf,
  repositoryDigest,
  type SoakStyleDeps
} from "./soak-style.js";

// The two reads a soak-style run adds (F6 T195): the exact-undo drill and the end-state read, on
// fake topic services, so the drill's verdicts are the ones the report gates on.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const root = id(1);

function shape(
  children: number[],
  overrides: Partial<TopicShape["summary"]> = {},
  truncated = false
): TopicShape {
  const nodes = [
    {
      id: root,
      parentId: null,
      depth: 0,
      title: null,
      management: "ai",
      items: 0,
      directItems: 0,
      children: children[0] ?? 0,
      health: "ok",
      newThisWeek: 0,
      coherence: null
    },
    ...children.slice(1).map((count, index) => ({
      id: id(index + 2),
      parentId: root,
      depth: 1,
      title: `Secret${index}`,
      management: "ai",
      items: 0,
      directItems: 0,
      children: count,
      health: "ok",
      newThisWeek: 0,
      coherence: null
    }))
  ];
  return {
    generation: 5,
    summary: {
      items: 120,
      topics: nodes.length - 1,
      meanDepth: 3.2,
      reachable: 1,
      unsortedShare: 0.01,
      needsVector: 0,
      soft: 0,
      hard: 0,
      ...overrides
    },
    nodes,
    truncated,
    warnings: [],
    changedToday: []
  } as unknown as TopicShape;
}

interface Step {
  before?: number;
  created?: number;
  undone?: number;
  after?: number;
  beforeDigest?: string;
  afterDigest?: string;
  blocked?: boolean;
}

/**
 * A drill harness driven by steps, one per attempt: the tree's generation as each read sees it, the
 * apply's and the undo's, and the digests. The default step is a clean drill (generations 5, 6, 7, 7).
 */
function harness(steps: Step[] = [{}], options: { shape?: TopicShape | null } = {}) {
  let attempt = -1;
  let reads = 0;
  const sleeps: number[] = [];
  const mutate = vi.fn(async () => ({
    changeSetId: id(9),
    generation: steps[Math.min(attempt, steps.length - 1)]?.created ?? 6
  }));
  const undo = vi.fn(async () => {
    const step = steps[Math.min(attempt, steps.length - 1)] ?? {};
    return step.blocked
      ? { status: "blocked", blockers: [{ kind: "x" }, { kind: "y" }] }
      : { status: "undone", changeSetId: id(10), generation: step.undone ?? 7 };
  });
  const deps: SoakStyleDeps = {
    topics: {
      mutate,
      undo,
      shape: async () => (options.shape === undefined ? shape([3, 5, 6]) : options.shape)
    } as unknown as SoakStyleDeps["topics"],
    digest: async () => {
      // Reads come in pairs: the one before the apply, then the one after the undo.
      const before = reads % 2 === 0;
      reads += 1;
      if (before) attempt += 1;
      const step = steps[Math.min(attempt, steps.length - 1)] ?? {};
      return before
        ? { treeId: "t", digest: step.beforeDigest ?? "A", generation: step.before ?? 5 }
        : { treeId: "t", digest: step.afterDigest ?? "A", generation: step.after ?? 7 };
    },
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
    }
  };
  return { deps, mutate, undo, sleeps };
}

const ports = (deps: SoakStyleDeps) =>
  createStylePorts(deps, { drill: { attempts: 3, retrySeconds: 20 }, seed: 20261127 });

describe("the exact-undo drill", () => {
  it("creates a topic under the root, undoes it, and reads the records back equal", async () => {
    const h = harness();
    const detail = await ports(h.deps).undoDrill(0);
    expect(h.mutate).toHaveBeenCalledWith({ op: "create", parentId: root, title: "Undo drill 1" });
    expect(h.undo).toHaveBeenCalledWith({ changeSetId: id(9) });
    expect(detail).toMatchObject({ outcome: "exact", exact: true, comparable: true, attempts: 1 });
    expect(h.sleeps).toEqual([]);
  });

  it.each([
    ["a commit before the apply", { created: 7, undone: 8, after: 8 }],
    ["a commit after the undo", { after: 8 }],
    ["a commit between the apply and the undo", { undone: 8, after: 8 }]
  ])(
    "reads %s as inconclusive, never as exact or failed, after every attempt",
    async (_name, step) => {
      // The digests differ too: a good run must not FAIL because the tree moved under the drill.
      const h = harness([{ ...step, afterDigest: "B" }]);
      const detail = await ports(h.deps).undoDrill(0);
      expect(detail).toMatchObject({
        outcome: "inconclusive",
        exact: null,
        comparable: false,
        attempts: 3
      });
      expect(h.mutate).toHaveBeenCalledTimes(3);
    }
  );

  it("an equal read is still inconclusive when a commit came in the window", async () => {
    const h = harness([{ after: 8 }]);
    expect(await ports(h.deps).undoDrill(0)).toMatchObject({ outcome: "inconclusive" });
  });

  it("retries an inconclusive drill, spaced about 20 s by a seeded draw, and reads the retry exact", async () => {
    const h = harness([{ after: 8, afterDigest: "B" }, {}]);
    const detail = await ports(h.deps).undoDrill(2);
    expect(detail).toMatchObject({ outcome: "exact", exact: true, attempt: 2, attempts: 2 });
    expect(h.mutate).toHaveBeenCalledTimes(2);
    expect(h.sleeps).toHaveLength(1);
    expect(h.sleeps[0]).toBeGreaterThanOrEqual(15_000);
    expect(h.sleeps[0]).toBeLessThanOrEqual(25_000);
    // The spacing is a function of the seed and the drill, never of a clock.
    const again = harness([{ after: 8, afterDigest: "B" }, {}]);
    await ports(again.deps).undoDrill(2);
    expect(again.sleeps).toEqual(h.sleeps);
  });

  it("fails when the records differ and the two commits were the only ones, naming the topic left", async () => {
    const base = shape([3, 5]);
    const h = harness([{ afterDigest: "B" }], {
      shape: {
        ...base,
        nodes: [...base.nodes, { ...base.nodes[1]!, id: id(77), title: "Undo drill 2" }]
      } as TopicShape
    });
    const error = await ports(h.deps)
      .undoDrill(1)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(SoakActionFailure);
    expect((error as SoakActionFailure).detail).toMatchObject({
      outcome: "not_exact",
      exact: false,
      comparable: true,
      changeSetId: id(9),
      createdTopicId: id(77)
    });
    // A failure is not retried.
    expect(h.mutate).toHaveBeenCalledTimes(1);
  });

  it("fails a blocked undo, names how many blockers held it and the change-set that stays", async () => {
    const h = harness([{ blocked: true }]);
    const error = await ports(h.deps)
      .undoDrill(0)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(SoakActionFailure);
    expect((error as SoakActionFailure).detail).toMatchObject({
      outcome: "blocked",
      blockers: 2,
      changeSetId: id(9)
    });
  });

  it("names the topic left in the tree when the undo throws instead of returning blocked", async () => {
    const base = shape([3, 5]);
    const h = harness([{}], {
      shape: {
        ...base,
        nodes: [...base.nodes, { ...base.nodes[1]!, id: id(78), title: "Undo drill 1" }]
      } as TopicShape
    });
    h.undo.mockRejectedValue(new Error("topics.errors.stale"));
    const error = await ports(h.deps)
      .undoDrill(0)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(SoakActionFailure);
    expect((error as Error).message).toBe("topics.errors.stale");
    expect((error as SoakActionFailure).detail).toMatchObject({
      outcome: "error",
      changeSetId: id(9),
      createdTopicId: id(78)
    });
  });

  it("reports an engine error as a failed drill with its message", async () => {
    const h = harness();
    h.mutate.mockRejectedValue(new Error("topics.errors.stale"));
    const error = await ports(h.deps)
      .undoDrill(0)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(SoakActionFailure);
    expect((error as Error).message).toBe("topics.errors.stale");
  });

  it("does nothing, and says so, with no active tree or no root", async () => {
    const none = harness();
    none.deps.digest = async () => null;
    expect(await ports(none.deps).undoDrill(0)).toEqual({ outcome: "no_tree" });
    expect(none.mutate).not.toHaveBeenCalled();
    const empty = harness([{}], { shape: null });
    expect(await ports(empty.deps).undoDrill(0)).toEqual({ outcome: "no_topic" });
    expect(empty.mutate).not.toHaveBeenCalled();
  });
});

describe("the end-state read", () => {
  it("counts the internal nodes, the 4 to 9 band and the single-child topics, and no title", () => {
    // Root with 5 children, then children of 4, 1, 0, 9 and 10 topics each.
    const record = endStateOf(shape([5, 4, 1, 0, 9, 10]), "2026-11-27T02:30:00.000Z");
    expect(record).toEqual({
      type: "end_state",
      at: "2026-11-27T02:30:00.000Z",
      shape: {
        items: 120,
        topics: 5,
        meanDepth: 3.2,
        unsortedShare: 0.01,
        // Below the root: the topics of 4, 1, 9 and 10 children; the root's own 5 are apart (D12).
        internalNodes: 4,
        internalAt4to9: 2,
        singleChildChains: 1,
        truncated: false
      }
    });
    expect(JSON.stringify(record)).not.toContain("Secret");
  });

  it("counts a root with one child as a single-child topic, as the product's metric does", () => {
    expect(endStateOf(shape([1, 0]), "2026-11-27T02:30:00.000Z").shape).toMatchObject({
      internalNodes: 0,
      singleChildChains: 1
    });
  });

  it("records a missing shape, with the reason when the read failed", async () => {
    expect(endStateOf(null, "2026-11-27T02:30:00.000Z")).toEqual({
      type: "end_state",
      at: "2026-11-27T02:30:00.000Z",
      shape: null
    });
    const failing = harness();
    failing.deps.topics.shape = async () => {
      throw new Error("topics.errors.notFound");
    };
    expect(await createStylePorts(failing.deps, { now: () => 0 }).endState()).toMatchObject({
      shape: null,
      error: "topics.errors.notFound"
    });
  });

  it("reads the whole tree at the deepest and widest the read allows", async () => {
    const reads: unknown[] = [];
    const h = harness();
    h.deps.topics.shape = async (input: unknown) => {
      reads.push(input);
      return shape([2, 4]);
    };
    await createStylePorts(h.deps).endState();
    expect(reads[0]).toMatchObject({ rootId: null, depth: 7, nodeLimit: 2_000 });
  });
});

describe("the digest's read (A: one snapshot for the generation and the records)", () => {
  /**
   * A fake database: the live state moves when a write lands; a client in a transaction reads the
   * snapshot taken at its `begin`, a read on the pool reads the live state.
   */
  function database() {
    const live = { generation: 7, records: "records@7" };
    const queries: string[] = [];
    let released = 0;
    let landOnRecordsRead = true;
    const client = {
      snapshot: null as null | typeof live,
      query: async (sql: string) => {
        queries.push(sql);
        if (sql.startsWith("begin")) client.snapshot = { ...live };
        if (sql === "commit" || sql === "rollback") client.snapshot = null;
        return { rows: [] };
      },
      release: () => {
        released += 1;
      }
    };
    const pool = { connect: async () => client } as never;
    const repository = {
      activeTree: async (db?: { snapshot?: typeof live | null }) => ({
        id: "tree",
        generation: (db?.snapshot ?? live).generation
      }),
      readTreeRecords: async (_id: string, db?: { snapshot?: typeof live | null }) => {
        // A write lands between the generation read and the records read.
        if (landOnRecordsRead) {
          landOnRecordsRead = false;
          live.generation = 8;
          live.records = "records@8";
        }
        return (db?.snapshot ?? live).records;
      }
    };
    return { pool, repository, queries, released: () => released, live };
  }

  it("reads the generation and the records of one snapshot, in one read-only repeatable-read transaction", async () => {
    const db = database();
    const digest = await repositoryDigest(db.pool, {
      repositoryOf: () => db.repository as never,
      dump: (records) => String(records)
    })();
    // The write landed in the middle, and the read still holds one moment: 7 with the records of 7.
    expect(db.live.generation).toBe(8);
    expect(digest).toEqual({ treeId: "tree", digest: "records@7", generation: 7 });
    expect(db.queries).toEqual(["begin isolation level repeatable read read only", "commit"]);
    expect(db.released()).toBe(1);
  });

  it("rolls back and gives the client back when a read fails", async () => {
    const db = database();
    db.repository.readTreeRecords = async () => {
      throw new Error("connection lost");
    };
    await expect(
      repositoryDigest(db.pool, { repositoryOf: () => db.repository as never })()
    ).rejects.toThrow("connection lost");
    expect(db.queries).toEqual(["begin isolation level repeatable read read only", "rollback"]);
    expect(db.released()).toBe(1);
  });

  it("returns null with no active tree", async () => {
    const db = database();
    db.repository.activeTree = async () => null as never;
    expect(
      await repositoryDigest(db.pool, { repositoryOf: () => db.repository as never })()
    ).toBeNull();
    expect(db.queries.at(-1)).toBe("commit");
  });
});
