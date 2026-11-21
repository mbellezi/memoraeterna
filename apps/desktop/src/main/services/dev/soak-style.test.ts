import type { TopicShape } from "@app/domain";
import { describe, expect, it, vi } from "vitest";

import { SoakActionFailure } from "./soak-driver.js";
import { createStylePorts, endStateOf, type SoakStyleDeps } from "./soak-style.js";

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

interface Harness {
  deps: SoakStyleDeps;
  mutate: ReturnType<typeof vi.fn>;
  undo: ReturnType<typeof vi.fn>;
  digests: Array<{ treeId: string; digest: string } | null>;
}

function harness(
  options: {
    digests?: Array<{ treeId: string; digest: string } | null>;
    created?: { changeSetId: string; generation: number };
    undone?: unknown;
    shape?: TopicShape | null;
  } = {}
): Harness {
  const digests = options.digests ?? [
    { treeId: "t", digest: "A" },
    { treeId: "t", digest: "A" }
  ];
  const mutate = vi.fn(async () => options.created ?? { changeSetId: id(9), generation: 10 });
  const undo = vi.fn(
    async () => options.undone ?? { status: "undone", changeSetId: id(10), generation: 11 }
  );
  let read = 0;
  return {
    mutate,
    undo,
    digests,
    deps: {
      topics: {
        mutate,
        undo,
        shape: async () => (options.shape === undefined ? shape([3, 5, 6]) : options.shape)
      } as unknown as SoakStyleDeps["topics"],
      digest: async () => digests[Math.min(read++, digests.length - 1)] ?? null
    }
  };
}

describe("the exact-undo drill", () => {
  it("creates a topic under the root, undoes it, and reads the records back equal", async () => {
    const h = harness();
    const detail = await createStylePorts(h.deps).undoDrill(0);
    expect(h.mutate).toHaveBeenCalledWith({ op: "create", parentId: root, title: "Undo drill 1" });
    expect(h.undo).toHaveBeenCalledWith({ changeSetId: id(9) });
    expect(detail).toMatchObject({ outcome: "exact", exact: true, concurrent: false });
  });

  it("fails when the records differ and nothing else committed between the two", async () => {
    const h = harness({
      digests: [
        { treeId: "t", digest: "A" },
        { treeId: "t", digest: "B" }
      ]
    });
    const error = await createStylePorts(h.deps)
      .undoDrill(1)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(SoakActionFailure);
    expect((error as SoakActionFailure).detail).toMatchObject({
      outcome: "not_exact",
      exact: false,
      concurrent: false
    });
  });

  it("reads inconclusive, not exact and not failed, when another commit came between the two", async () => {
    // Generation 10 for the apply, 12 for the undo: a commit of the engine's own landed between.
    const h = harness({
      digests: [
        { treeId: "t", digest: "A" },
        { treeId: "t", digest: "B" }
      ],
      undone: { status: "undone", changeSetId: id(10), generation: 12 }
    });
    expect(await createStylePorts(h.deps).undoDrill(2)).toMatchObject({
      outcome: "inconclusive",
      exact: null,
      concurrent: true
    });
  });

  it("counts an equal read as exact even when a commit came between (it restored the records)", async () => {
    const h = harness({ undone: { status: "undone", changeSetId: id(10), generation: 13 } });
    expect(await createStylePorts(h.deps).undoDrill(3)).toMatchObject({
      outcome: "exact",
      exact: true,
      concurrent: true
    });
  });

  it("fails a blocked undo and names how many blockers held it", async () => {
    const h = harness({ undone: { status: "blocked", blockers: [{ kind: "x" }, { kind: "y" }] } });
    const error = await createStylePorts(h.deps)
      .undoDrill(0)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(SoakActionFailure);
    expect((error as SoakActionFailure).detail).toMatchObject({ outcome: "blocked", blockers: 2 });
  });

  it("reports an engine error as a failed drill with its message", async () => {
    const h = harness();
    h.mutate.mockRejectedValue(new Error("topics.errors.stale"));
    const error = await createStylePorts(h.deps)
      .undoDrill(0)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(SoakActionFailure);
    expect((error as Error).message).toBe("topics.errors.stale");
  });

  it("does nothing, and says so, with no active tree or no root", async () => {
    const none = harness({ digests: [null] });
    expect(await createStylePorts(none.deps).undoDrill(0)).toEqual({ outcome: "no_tree" });
    expect(none.mutate).not.toHaveBeenCalled();
    const empty = harness({ shape: null });
    expect(await createStylePorts(empty.deps).undoDrill(0)).toEqual({ outcome: "no_topic" });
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
        internalNodes: 5,
        internalAt4to9: 3,
        singleChildChains: 1,
        truncated: false
      }
    });
    expect(JSON.stringify(record)).not.toContain("Secret");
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
    expect(await createStylePorts(failing.deps, () => 0).endState()).toMatchObject({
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
