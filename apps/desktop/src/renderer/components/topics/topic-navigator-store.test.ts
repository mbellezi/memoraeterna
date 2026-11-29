import { describe, expect, it, vi } from "vitest";
import {
  FakeTopics,
  historyEntry,
  id,
  noteLeaf,
  settle,
  sourceLeaf,
  type FakeTopic
} from "./topic-fixtures";
import { createFakeAppEvents } from "../../lib/fake-app-events";
import {
  followNavigatorEvents,
  objectChangeDebounceMs,
  objectChangeMaxWaitMs,
  TopicNavigatorStore
} from "./topic-navigator-store";
import { rootBranchKey, topicRows, unsortedKey, unsortedRows } from "./topic-navigation";

const R = id(1);
const A = id(2);
const B = id(3);
const C = id(4);
const A1 = id(5);
const A2 = id(6);

const manyLeaves = (count: number) => Array.from({ length: count }, (_, n) => noteLeaf(n));

/** Root with three areas; A holds two subtopics and eight leaves; the root holds two unsorted items. */
function sample(extra: FakeTopic[] = []): FakeTopics {
  return new FakeTopics({
    rootId: R,
    topics: [
      {
        id: R,
        parentId: null,
        title: null,
        children: [A, B, C],
        leaves: [sourceLeaf(1, { unsorted: true }), noteLeaf(90, { unsorted: true })]
      },
      { id: A, parentId: R, title: "Memory", children: [A1, A2], leaves: manyLeaves(8) },
      { id: B, parentId: R, title: "Literature", leaves: [noteLeaf(40), noteLeaf(41)] },
      { id: C, parentId: R, title: "Open science" },
      { id: A1, parentId: A, title: "Decay models", leaves: [noteLeaf(50)] },
      { id: A2, parentId: A, title: "Replications", leaves: [noteLeaf(60), noteLeaf(61)] },
      ...extra
    ]
  });
}

const open = async (fake: FakeTopics) => {
  const store = new TopicNavigatorStore(fake.api);
  store.setActive(true);
  await settle();
  return store;
};

const titles = (store: TopicNavigatorStore) =>
  topicRows(store.getSnapshot().branches, store.getSnapshot().expanded).map((row) =>
    row.type === "topic"
      ? (row.node.title ?? "?")
      : row.type === "leaf"
        ? row.leaf.title
        : `<${row.type}>`
  );

describe("the first load", () => {
  it("reads nothing while the Wiki is hidden", async () => {
    const fake = sample();
    const store = new TopicNavigatorStore(fake.api);
    store.handleChanged({ topicIds: null });
    store.handleHistoryChanged();
    store.setActive(false);
    await settle();
    expect(fake.calls.tree).toHaveLength(0);
    expect(fake.calls.history).toHaveLength(0);
    expect(fake.calls.status).toBe(0);
  });

  it("reads the root with its leaves, the places and the status once it is shown", async () => {
    const fake = sample();
    const store = await open(fake);
    expect(fake.calls.tree).toEqual([
      { parentId: null, limit: 100, includeItems: true, itemLimit: 5 }
    ]);
    expect(fake.calls.history).toEqual([
      { limit: 10, kinds: ["topic", "note", "source", "entity"] }
    ]);
    expect(fake.calls.status).toBe(1);
    const root = store.getSnapshot().branches.get(rootBranchKey)!;
    expect(root.phase).toBe("ready");
    expect(titles(store)).toEqual(["Memory", "Literature", "Open science"]);
    // The root's own leaves are the Unsorted group.
    expect(unsortedRows(store.getSnapshot().branches, new Set())).toHaveLength(1);
  });

  it("shows a failed first load as failed and reads it again on retry", async () => {
    const fake = sample();
    fake.failNext.tree = "boom";
    const store = await open(fake);
    expect(store.getSnapshot().branches.get(rootBranchKey)?.phase).toBe("error");
    store.retryBranch(null);
    expect(store.getSnapshot().branches.get(rootBranchKey)?.phase).toBe("loading");
    await settle();
    expect(store.getSnapshot().branches.get(rootBranchKey)?.phase).toBe("ready");
  });

  it("says there is no tree yet when the root answers nothing", async () => {
    const fake = sample();
    fake.topics.get(R)!.redirectTo = A;
    const store = await open(fake);
    const root = store.getSnapshot().branches.get(rootBranchKey)!;
    expect(root.phase).toBe("ready");
    expect(root.data).toBeNull();
  });

  it("shows the first tree when it is born, whatever topics its change names", async () => {
    const fake = sample();
    fake.topics.get(R)!.redirectTo = A;
    const store = await open(fake);
    expect(store.getSnapshot().branches.get(rootBranchKey)?.data).toBeNull();
    // The tree is born (the first source's notes are placed): its change names its new topics only.
    delete fake.topics.get(R)!.redirectTo;
    fake.generation = 2;
    const reads = fake.calls.tree.length;
    store.handleChanged({ topicIds: [A1, A2] });
    // While the root is read again, what stood for it stays: no skeleton between the two.
    expect(store.getSnapshot().branches.get(rootBranchKey)).toMatchObject({
      phase: "ready",
      data: null
    });
    await settle();
    expect(fake.calls.tree.slice(reads)).toContainEqual(
      expect.objectContaining({ parentId: null })
    );
    expect(titles(store)).toEqual(["Memory", "Literature", "Open science"]);
  });

  it("reads the root again when the tree is born while its first read is on its way", async () => {
    const fake = sample();
    fake.topics.get(R)!.redirectTo = A;
    fake.hold = [];
    const store = new TopicNavigatorStore(fake.api);
    store.setActive(true);
    await settle();
    // The first read answers "no tree"; the tree is born before that answer lands.
    delete fake.topics.get(R)!.redirectTo;
    fake.generation = 2;
    store.handleChanged({ topicIds: [A1] });
    await settle();
    const held = fake.hold;
    fake.hold = null;
    for (const release of held) release();
    await settle();
    expect(titles(store)).toEqual(["Memory", "Literature", "Open science"]);
  });

  it("keeps the line that stands for a missing tree when reading it again fails", async () => {
    const fake = sample();
    fake.topics.get(R)!.redirectTo = A;
    const store = await open(fake);
    fake.failNext.tree = "boom";
    store.handleChanged({ topicIds: null });
    await settle();
    expect(store.getSnapshot().branches.get(rootBranchKey)).toMatchObject({
      phase: "ready",
      data: null
    });
  });

  it("reads a failed load again when the Wiki is shown again, and refreshes a good one in place", async () => {
    const fake = sample();
    fake.failNext.tree = "boom";
    const store = await open(fake);
    store.setActive(false);
    store.setActive(true);
    await settle();
    expect(store.getSnapshot().branches.get(rootBranchKey)?.phase).toBe("ready");
    const reads = fake.calls.tree.length;
    store.setActive(false);
    store.setActive(true);
    await settle();
    // Nothing was pushed meanwhile, so a good tree is not read again.
    expect(fake.calls.tree).toHaveLength(reads);
  });
});

describe("open branches", () => {
  it("reads a branch with its leaves when it opens, once", async () => {
    const fake = sample();
    const store = await open(fake);
    store.expand(A);
    expect(store.getSnapshot().branches.get(A)?.phase).toBe("loading");
    await settle();
    expect(fake.calls.tree.at(-1)).toEqual({
      parentId: A,
      limit: 100,
      includeItems: true,
      itemLimit: 5
    });
    expect(titles(store).slice(0, 4)).toEqual(["Memory", "Decay models", "Replications", "Note 0"]);
    store.collapse(A);
    store.expand(A);
    await settle();
    expect(fake.calls.tree.filter((call) => call.parentId === A)).toHaveLength(1);
  });

  it("reads the open branches under a topic that was opened before its parent", async () => {
    const fake = sample();
    const store = await open(fake);
    store.expand(A);
    store.expand(A1);
    await settle();
    expect(fake.calls.tree.filter((call) => call.parentId === A1)).toHaveLength(1);
    store.collapseAll();
    expect(store.getSnapshot().expanded.size).toBe(0);
  });

  it("shows a branch that failed to load and reads it again on retry", async () => {
    const fake = sample();
    const store = await open(fake);
    fake.failNext.tree = "boom";
    store.expand(A);
    await settle();
    expect(store.getSnapshot().branches.get(A)?.phase).toBe("error");
    store.retryBranch(A);
    await settle();
    expect(store.getSnapshot().branches.get(A)?.phase).toBe("ready");
  });

  it("forgets a topic that left the tree and refreshes what was shown", async () => {
    const fake = sample();
    const store = await open(fake);
    store.expand(B);
    await settle();
    fake.topics.get(R)!.children = [A, C];
    fake.topics.delete(B);
    fake.generation = 2;
    store.handleChanged({ topicIds: [R] });
    await settle();
    expect(titles(store)).toEqual(["Memory", "Open science"]);
  });
});

describe("more topics and more leaves", () => {
  it("reads the rest of a long branch page by page", async () => {
    const children = Array.from({ length: 130 }, (_, n) => id(1000 + n));
    const fake = sample(
      children.map((child, n) => ({ id: child, parentId: C, title: `Child ${n}` }) as FakeTopic)
    );
    fake.topics.get(C)!.children = children;
    const store = await open(fake);
    store.expand(C);
    await settle();
    expect(store.getSnapshot().branches.get(C)?.data?.nodes).toHaveLength(100);
    expect(store.getSnapshot().branches.get(C)?.data?.nextCursor).toBe("100");
    await store.loadMoreTopics(C);
    expect(store.getSnapshot().branches.get(C)?.data?.nodes).toHaveLength(130);
    expect(store.getSnapshot().branches.get(C)?.data?.nextCursor).toBeNull();
    expect(fake.calls.tree.at(-1)).toMatchObject({
      parentId: C,
      cursor: "100",
      includeItems: false
    });
  });

  it("reads the topic again from the start when its cursor went stale", async () => {
    const children = Array.from({ length: 130 }, (_, n) => id(1000 + n));
    const fake = sample(
      children.map((child, n) => ({ id: child, parentId: C, title: `Child ${n}` }) as FakeTopic)
    );
    fake.topics.get(C)!.children = children;
    const store = await open(fake);
    store.expand(C);
    await settle();
    fake.failNext.tree = "Error invoking remote method: Error: topics.errors.stale";
    await store.loadMoreTopics(C);
    await settle();
    expect(store.getSnapshot().branches.get(C)?.phase).toBe("ready");
    expect(store.getSnapshot().branches.get(C)?.moreTopics).toBe("idle");
    expect(fake.calls.tree.filter((call) => call.parentId === C).length).toBeGreaterThanOrEqual(3);
  });

  it("marks a failed page and lets it be asked for again", async () => {
    const children = Array.from({ length: 130 }, (_, n) => id(1000 + n));
    const fake = sample(
      children.map((child, n) => ({ id: child, parentId: C, title: `Child ${n}` }) as FakeTopic)
    );
    fake.topics.get(C)!.children = children;
    const store = await open(fake);
    store.expand(C);
    await settle();
    fake.failNext.tree = "boom";
    await store.loadMoreTopics(C);
    expect(store.getSnapshot().branches.get(C)?.moreTopics).toBe("error");
    await store.loadMoreTopics(C);
    expect(store.getSnapshot().branches.get(C)?.data?.nodes).toHaveLength(130);
  });

  it("reads past the first five leaves of a topic", async () => {
    const fake = sample();
    const store = await open(fake);
    store.expand(A);
    await settle();
    expect(store.getSnapshot().branches.get(A)?.data?.moreItems).toBe(3);
    await store.loadMoreItems(A);
    const data = store.getSnapshot().branches.get(A)!.data!;
    expect(data.items).toHaveLength(8);
    expect(data.moreItems).toBe(0);
    expect(fake.calls.notes).toEqual([{ id: A, scope: "direct", kind: "all", limit: 50 }]);
  });

  it("reads the Unsorted group's leaves through the root", async () => {
    const fake = sample();
    fake.topics.get(R)!.leaves = [
      ...Array.from({ length: 7 }, (_, n) => sourceLeaf(n, { unsorted: true }))
    ];
    const store = await open(fake);
    expect(store.getSnapshot().branches.get(rootBranchKey)?.data?.moreItems).toBe(2);
    await store.loadMoreItems(null);
    expect(store.getSnapshot().branches.get(rootBranchKey)?.data?.items).toHaveLength(7);
    expect(fake.calls.notes[0]?.id).toBe(R);
    store.expand(unsortedKey);
    expect(store.getSnapshot().expanded.has(unsortedKey)).toBe(true);
  });

  it("pages leaves with the cursor when there are more than a page", async () => {
    const fake = sample();
    fake.topics.get(B)!.leaves = manyLeaves(120);
    const store = await open(fake);
    store.expand(B);
    await settle();
    await store.loadMoreItems(B);
    expect(store.getSnapshot().branches.get(B)?.data?.items).toHaveLength(50);
    expect(store.getSnapshot().branches.get(B)?.data?.moreItems).toBe(70);
    await store.loadMoreItems(B);
    expect(store.getSnapshot().branches.get(B)?.data?.items).toHaveLength(100);
    await store.loadMoreItems(B);
    const data = store.getSnapshot().branches.get(B)!.data!;
    expect(data.items).toHaveLength(120);
    expect(data.moreItems).toBe(0);
  });
});

describe("pushed changes", () => {
  it("reads again only the shown branches that show a changed topic", async () => {
    const fake = sample();
    const store = await open(fake);
    store.expand(A);
    store.expand(B);
    await settle();
    const before = fake.calls.tree.length;
    fake.generation = 2;
    store.handleChanged({ topicIds: [A2, A, R] });
    await settle();
    const refreshed = fake.calls.tree.slice(before).map((call) => call.parentId);
    // The root lists A, and A lists A2; B was not named and stays as it was.
    expect(refreshed.sort()).toEqual([A, null].sort());
  });

  it("does not read a branch that is closed, but drops it so it is read when opened", async () => {
    const fake = sample();
    const store = await open(fake);
    store.expand(A);
    await settle();
    store.collapse(A);
    const before = fake.calls.tree.length;
    fake.generation = 2;
    store.handleChanged({ topicIds: [A] });
    await settle();
    const refreshed = fake.calls.tree.slice(before).map((call) => call.parentId);
    expect(refreshed).toEqual([null]);
    expect(store.getSnapshot().branches.has(A)).toBe(false);
    store.expand(A);
    await settle();
    expect(store.getSnapshot().branches.get(A)?.phase).toBe("ready");
  });

  it("reads every shown branch when the change was too broad to list", async () => {
    const fake = sample();
    const store = await open(fake);
    store.expand(A);
    await settle();
    const before = fake.calls.tree.length;
    store.handleChanged({ topicIds: null });
    await settle();
    expect(fake.calls.tree.length - before).toBe(2);
  });

  it("ignores a change that names topics no branch shows", async () => {
    const fake = sample();
    const store = await open(fake);
    const before = fake.calls.tree.length;
    store.handleChanged({ topicIds: [id(999)] });
    await settle();
    expect(fake.calls.tree).toHaveLength(before);
    // The status line still follows, as it is cheap.
    expect(fake.calls.status).toBe(2);
  });

  it("keeps changes pushed while hidden and applies them when shown", async () => {
    const fake = sample();
    const store = await open(fake);
    store.setActive(false);
    const before = fake.calls.tree.length;
    fake.generation = 2;
    store.handleChanged({ topicIds: [R] });
    store.handleChanged({ topicIds: [A] });
    await settle();
    expect(fake.calls.tree).toHaveLength(before);
    store.setActive(true);
    await settle();
    // One read of the root for both events.
    expect(fake.calls.tree.slice(before)).toHaveLength(1);
  });

  it("runs one refresh at a time and follows with one more for what arrived meanwhile", async () => {
    const fake = sample();
    const store = await open(fake);
    const before = fake.calls.tree.length;
    fake.hold = [];
    store.handleChanged({ topicIds: [R] });
    await settle();
    store.handleChanged({ topicIds: [R] });
    store.handleChanged({ topicIds: [R] });
    await settle();
    expect(fake.calls.tree.length - before).toBe(1);
    const held = fake.hold;
    fake.hold = null;
    held.forEach((release) => release());
    await settle();
    await settle();
    expect(fake.calls.tree.length - before).toBe(2);
  });

  it("keeps what is shown when a refresh fails, and drops an answer a newer read overtook", async () => {
    const fake = sample();
    const store = await open(fake);
    fake.failNext.tree = "boom";
    store.handleChanged({ topicIds: [R] });
    await settle();
    expect(store.getSnapshot().branches.get(rootBranchKey)?.phase).toBe("ready");
    expect(titles(store)).toEqual(["Memory", "Literature", "Open science"]);
    // An answer older than the one shown is not applied.
    fake.generation = 0;
    fake.topics.get(R)!.children = [C];
    store.handleChanged({ topicIds: [R] });
    await settle();
    expect(titles(store)).toEqual(["Memory", "Literature", "Open science"]);
  });

  it("applies the newest of two reads of the same branch even when the older answers last", async () => {
    const fake = sample();
    const store = await open(fake);
    fake.hold = [];
    fake.generation = 2;
    fake.topics.get(R)!.children = [A, B];
    store.handleChanged({ topicIds: [R] });
    await settle();
    // The tree moves on while that read is held; a second read is asked for and answers first.
    fake.generation = 3;
    fake.topics.get(R)!.children = [A];
    store.retryBranch(null);
    await settle();
    const [older, newer] = fake.hold;
    fake.hold = null;
    newer!();
    await settle();
    older!();
    await settle();
    expect(titles(store)).toEqual(["Memory"]);
    expect(store.getSnapshot().branches.get(rootBranchKey)?.data?.generation).toBe(3);
  });
});

describe("revealing a topic", () => {
  it("opens the path to it, reads each branch and asks for a scroll", async () => {
    const fake = sample();
    const store = await open(fake);
    await store.reveal(A2);
    const snapshot = store.getSnapshot();
    expect(snapshot.expanded.has(A)).toBe(true);
    expect(snapshot.branches.get(A)?.phase).toBe("ready");
    expect(snapshot.reveal).toEqual({ key: `t:${A2}`, token: 1 });
    await store.reveal(A2);
    expect(store.getSnapshot().reveal?.token).toBe(2);
  });

  it("follows a retired topic to its successor", async () => {
    const fake = sample([{ id: id(77), parentId: A, title: "Old", redirectTo: A2 }]);
    const store = await open(fake);
    await store.reveal(id(77));
    expect(store.getSnapshot().reveal?.key).toBe(`t:${A2}`);
  });

  it("gives up quietly for a topic that is gone or beyond the pages looked through", async () => {
    const fake = sample();
    const store = await open(fake);
    await store.reveal(id(12345));
    expect(store.getSnapshot().reveal).toBeNull();
    fake.failNext.path = "boom";
    await store.reveal(A);
    expect(store.getSnapshot().reveal).toBeNull();
  });

  it("looks through further pages of a long branch for the topic", async () => {
    const children = Array.from({ length: 250 }, (_, n) => id(2000 + n));
    const extra = children.map(
      (child, n) => ({ id: child, parentId: R, title: `Area ${n}` }) as FakeTopic
    );
    const fake = sample(extra);
    fake.topics.get(R)!.children = [A, ...children];
    const store = await open(fake);
    await store.reveal(children[220]!);
    expect(store.getSnapshot().reveal?.key).toBe(`t:${children[220]!}`);
  });
});

describe("following the note open in the top panel", () => {
  /** `objects.locate` for a note placed under Memory › Replications, or a note placed nowhere. */
  const locator = (placed: boolean) => async () => ({
    object: { kind: "note" as const, id: noteLeaf(61).id, title: "Note 61" },
    primaryPath: [
      { kind: "topic" as const, id: R, title: "" },
      ...(placed
        ? [
            { kind: "topic" as const, id: A, title: "Memory" },
            { kind: "topic" as const, id: A2, title: "Replications" }
          ]
        : []),
      { kind: "source" as const, id: id(900), title: "A source" },
      { kind: "note" as const, id: noteLeaf(61).id, title: "Note 61" }
    ],
    alsoIn: [],
    citedBy: [],
    counts: { alsoIn: 0, citedBy: 0, notes: 0, passages: 1, children: 0 }
  });

  it("opens the topic the note is placed in, lists the note and scrolls to its row", async () => {
    const fake = sample();
    const store = new TopicNavigatorStore({ ...fake.api, locate: locator(true) });
    store.setActive(true);
    await settle();
    await store.follow({ kind: "note", id: noteLeaf(61).id });
    const snapshot = store.getSnapshot();
    expect(snapshot.focus).toEqual({ topicId: A2, kind: "note", id: noteLeaf(61).id });
    expect(snapshot.expanded.has(A)).toBe(true);
    expect(snapshot.expanded.has(A2)).toBe(true);
    expect(snapshot.reveal?.key).toBe(`l:t:${A2}:note:${noteLeaf(61).id}:primary`);
    // The row exists in the tree the view draws.
    const rows = topicRows(snapshot.branches, snapshot.expanded, null, snapshot.focus);
    expect(rows.some((row) => row.key === snapshot.reveal?.key)).toBe(true);
  });

  it("follows nothing for a note that waits for a place, or when the panel shows no note", async () => {
    const fake = sample();
    const store = new TopicNavigatorStore({ ...fake.api, locate: locator(false) });
    store.setActive(true);
    await settle();
    await store.follow({ kind: "note", id: noteLeaf(61).id });
    expect(store.getSnapshot().focus).toBeNull();
    expect(store.getSnapshot().reveal).toBeNull();
    const placed = new TopicNavigatorStore({ ...fake.api, locate: locator(true) });
    placed.setActive(true);
    await settle();
    await placed.follow({ kind: "note", id: noteLeaf(61).id });
    await placed.follow(null);
    expect(placed.getSnapshot().focus).toBeNull();
  });

  it("follows the open note again once its place appears (a first import places its source)", async () => {
    const fake = sample();
    let placed = false;
    const store = new TopicNavigatorStore({
      ...fake.api,
      locate: async (input) => locator(placed)().then((located) => ({ ...located, input }))
    });
    store.setActive(true);
    await settle();
    await store.follow({ kind: "note", id: noteLeaf(61).id });
    expect(store.getSnapshot().focus).toBeNull();
    // The note is placed; the tree is told by the push, and follows without being asked again.
    placed = true;
    store.handleChanged({ topicIds: [A2] });
    await settle();
    expect(store.getSnapshot().focus).toEqual({ topicId: A2, kind: "note", id: noteLeaf(61).id });
    expect(store.getSnapshot().reveal?.key).toBe(`l:t:${A2}:note:${noteLeaf(61).id}:primary`);
  });

  it("leaves a placed follow alone when the change names no topic it is in", async () => {
    const fake = sample();
    const locate = vi.fn(locator(true));
    const store = new TopicNavigatorStore({ ...fake.api, locate });
    store.setActive(true);
    await settle();
    await store.follow({ kind: "note", id: noteLeaf(61).id });
    const calls = locate.mock.calls.length;
    store.handleChanged({ topicIds: [id(555)] });
    await settle();
    expect(locate.mock.calls.length).toBe(calls);
  });

  it("reads a long topic's leaves until the note is among them", async () => {
    const fake = sample();
    const deep = noteLeaf(7);
    const store = new TopicNavigatorStore({
      ...fake.api,
      locate: async () => ({
        ...(await locator(true)()),
        primaryPath: [
          { kind: "topic", id: R, title: "" },
          { kind: "topic", id: A, title: "Memory" },
          { kind: "note", id: deep.id, title: deep.title }
        ]
      })
    });
    store.setActive(true);
    await settle();
    await store.follow({ kind: "note", id: deep.id });
    expect(store.getSnapshot().reveal?.key).toBe(`l:t:${A}:note:${deep.id}:primary`);
  });

  /**
   * Screens 15 and 16 (gate U2, 11-17): a passage link opens a part of a paper (a division), which
   * the topic does not list; its root source is the topic's leaf.
   */
  const paper = sourceLeaf(70, {
    title: "Replication and Analysis of Ebbinghaus' Forgetting Curve"
  });
  const part = id(971);
  const partLocator = (rootListed: boolean) => async () => ({
    object: { kind: "source" as const, id: part, title: "The forgetting curve" },
    primaryPath: [
      { kind: "topic" as const, id: R, title: "" },
      { kind: "topic" as const, id: A, title: "Memory" },
      { kind: "source" as const, id: rootListed ? paper.id : id(972), title: paper.title },
      { kind: "source" as const, id: part, title: "The forgetting curve" }
    ],
    alsoIn: [],
    citedBy: [],
    counts: { alsoIn: 0, citedBy: 0, notes: 0, passages: 3, children: 0 }
  });
  const withPaper = () => {
    const fake = sample();
    fake.topics.get(A)!.leaves = [...manyLeaves(8), paper, ...manyLeaves(30).slice(10)];
    return fake;
  };

  it("marks the paper a followed part belongs to, in a window of its neighbours", async () => {
    const fake = withPaper();
    const store = new TopicNavigatorStore({ ...fake.api, locate: partLocator(true) });
    store.setActive(true);
    await settle();
    await store.follow({ kind: "source", id: part });
    const snapshot = store.getSnapshot();
    expect(snapshot.focus).toEqual({ topicId: A, kind: "source", id: paper.id });
    expect(snapshot.reveal?.key).toBe(`l:t:${A}:source:${paper.id}:primary`);
    const rows = topicRows(snapshot.branches, snapshot.expanded, null, snapshot.focus);
    const leaves = rows.filter((row) => row.type === "leaf" && row.parentKey === `t:${A}`);
    // The window: the paper and its two neighbours, and a row for the rest, not the whole list.
    expect(leaves).toHaveLength(3);
    expect(leaves.some((row) => row.type === "leaf" && row.leaf.id === paper.id)).toBe(true);
    expect(rows.some((row) => row.type === "more" && row.window === true)).toBe(true);
  });

  it("leaves the topic closed when nothing of the followed source is among its leaves", async () => {
    const fake = withPaper();
    const store = new TopicNavigatorStore({ ...fake.api, locate: partLocator(false) });
    store.setActive(true);
    await settle();
    await store.follow({ kind: "source", id: part });
    const snapshot = store.getSnapshot();
    expect(snapshot.expanded.has(A)).toBe(false);
    expect(snapshot.reveal?.key).toBe(`t:${A}`);
    const rows = topicRows(snapshot.branches, snapshot.expanded, null, snapshot.focus);
    expect(rows.some((row) => row.type === "leaf" && row.parentKey === `t:${A}`)).toBe(false);
  });

  /** Lets the held `tree` answers through. */
  const release = (fake: FakeTopics) => {
    const held = fake.hold ?? [];
    fake.hold = null;
    for (const answer of held) answer();
  };

  it("closes the topic a superseded follow opened, when the next follow does not list it either", async () => {
    const fake = withPaper();
    const store = new TopicNavigatorStore({ ...fake.api, locate: partLocator(false) });
    store.setActive(true);
    await settle();
    // Passage A opens the topic and waits for its leaves; passage B, another unlisted part of the
    // same topic, arrives meanwhile and finds the topic open.
    fake.hold = [];
    const first = store.follow({ kind: "source", id: part });
    await settle();
    expect(store.getSnapshot().expanded.has(A)).toBe(true);
    const second = store.follow({ kind: "source", id: id(973) });
    await settle();
    release(fake);
    await Promise.all([first, second]);
    await settle();
    expect(store.getSnapshot().expanded.has(A)).toBe(false);
  });

  it("never closes a topic the person opened while a follow read its leaves", async () => {
    const fake = withPaper();
    const store = new TopicNavigatorStore({ ...fake.api, locate: partLocator(false) });
    store.setActive(true);
    await settle();
    fake.hold = [];
    const following = store.follow({ kind: "source", id: part });
    await settle();
    // A click on the topic's row (activateRow opens its branch).
    store.expand(A);
    release(fake);
    await following;
    await settle();
    expect(store.getSnapshot().expanded.has(A)).toBe(true);
  });

  it("keeps the open topic's branch closed once the person closed it, while it stays the open one", async () => {
    const store = new TopicNavigatorStore(sample().api);
    store.setActive(true);
    await settle();
    await store.reveal(A, { open: true });
    expect(store.getSnapshot().expanded.has(A)).toBe(true);
    store.toggle(A);
    // The navigator shown again reveals the same open topic: the branch stays as the person left it.
    await store.reveal(A, { open: true });
    expect(store.getSnapshot().expanded.has(A)).toBe(false);
    // Another topic opened, then this one again: it opens as a newly opened topic does.
    await store.reveal(B, { open: true });
    await store.reveal(A, { open: true });
    expect(store.getSnapshot().expanded.has(A)).toBe(true);
  });
});

describe("pinned and recent items", () => {
  it("lists pins and recents, resolving topics to live ones and dropping the ones that are gone", async () => {
    const gone = id(4040);
    const fake = sample([{ id: id(77), parentId: A, title: "Old", redirectTo: A2 }]);
    fake.history = [
      historyEntry({
        address: `memora://topic/${A}`,
        kind: "topic",
        id: A,
        title: "Memory",
        pinned: true
      }),
      historyEntry({
        address: `memora://topic/${id(77)}`,
        kind: "topic",
        id: id(77),
        title: "Old"
      }),
      historyEntry({ address: `memora://topic/${gone}`, kind: "topic", id: gone, title: "Gone" }),
      historyEntry({ address: `memora://source/${id(8)}`, kind: "source", id: id(8), title: "S" })
    ];
    const store = await open(fake);
    const { pinned, recents } = store.getSnapshot().places;
    expect(store.getSnapshot().places.phase).toBe("ready");
    expect(pinned.map((place) => [place.title, place.count])).toEqual([["Memory", 11]]);
    expect(recents.map((place) => [place.kind, place.title, place.id])).toEqual([
      ["topic", "Replications", A2],
      ["source", "S", id(8)]
    ]);
  });

  it("reads them again when the history changes, and keeps the list if that fails", async () => {
    const fake = sample();
    const store = await open(fake);
    const before = fake.calls.history.length;
    fake.history = [historyEntry()];
    store.handleHistoryChanged();
    await settle();
    expect(fake.calls.history).toHaveLength(before + 1);
    expect(store.getSnapshot().places.recents).toHaveLength(1);
    fake.failNext.history = "boom";
    store.handleHistoryChanged();
    await settle();
    expect(store.getSnapshot().places.phase).toBe("ready");
    expect(store.getSnapshot().places.recents).toHaveLength(1);
  });

  it("reads again only the topics a change touched", async () => {
    const fake = sample();
    fake.history = [
      historyEntry({ address: `memora://topic/${A}`, kind: "topic", id: A, title: "Memory" }),
      historyEntry({ address: `memora://topic/${B}`, kind: "topic", id: B, title: "Literature" })
    ];
    const store = await open(fake);
    expect(fake.calls.path.map((call) => call.id).sort()).toEqual([A, B].sort());
    fake.calls.path.length = 0;
    store.handleChanged({ topicIds: [R, B] });
    await settle();
    expect(fake.calls.path.map((call) => call.id)).toEqual([B]);
  });

  it("says so when the first load failed, and reads again on request", async () => {
    const fake = sample();
    fake.failNext.history = "boom";
    const store = await open(fake);
    expect(store.getSnapshot().places.phase).toBe("error");
    store.retryPlaces();
    await settle();
    expect(store.getSnapshot().places.phase).toBe("ready");
  });
});

describe("the status line", () => {
  it("follows each change and keeps the last status when a read fails", async () => {
    const fake = sample();
    const store = await open(fake);
    expect(store.getSnapshot().status?.phase).toBe("active");
    fake.status = {
      phase: "building",
      counts: { items: 10, placed: 4, pending: 6, needsGate: 0 }
    };
    store.handleChanged({ topicIds: [R] });
    await settle();
    expect(store.getSnapshot().status?.phase).toBe("building");
    fake.failNext.status = "boom";
    store.handleChanged({ topicIds: [R] });
    await settle();
    expect(store.getSnapshot().status?.phase).toBe("building");
  });

  it("asks before re-embedding, then queues it, and starts over once the model is settled", async () => {
    const fake = sample();
    fake.status = {
      phase: "active",
      blocked: "space_changed",
      reembedNotes: 120,
      counts: { items: 10, placed: 10, pending: 0, needsGate: 0 }
    };
    const store = await open(fake);
    await store.confirmReembed();
    expect(fake.calls.reembed).toBe(0);
    store.askReembed();
    expect(store.getSnapshot().reembed).toBe("confirming");
    store.cancelReembed();
    expect(store.getSnapshot().reembed).toBe("idle");
    store.askReembed();
    await store.confirmReembed();
    expect(fake.calls.reembed).toBe(1);
    expect(store.getSnapshot().reembed).toBe("queued");
    fake.status = { phase: "active", counts: { items: 10, placed: 10, pending: 0, needsGate: 0 } };
    store.handleChanged({ topicIds: [R] });
    await settle();
    expect(store.getSnapshot().reembed).toBe("idle");
  });

  it("reports a failed re-embedding and lets it be asked again", async () => {
    const fake = sample();
    const store = await open(fake);
    store.askReembed();
    fake.failNext.reembed = "topics.errors.unavailable";
    await store.confirmReembed();
    expect(store.getSnapshot().reembed).toBe("failed");
    store.askReembed();
    expect(store.getSnapshot().reembed).toBe("confirming");
  });
});

describe("the navigator follows the bus", () => {
  it("reads the tree again on tree.changed and the history on view.changed, and nothing once stopped", async () => {
    const fake = sample();
    const store = await open(fake);
    const bus = createFakeAppEvents();
    const stop = followNavigatorEvents(() => bus.api, store);
    expect(bus.listening("tree.changed")).toBe(1);
    expect(bus.listening("view.changed")).toBe(1);
    const trees = fake.calls.tree.length;
    const histories = fake.calls.history.length;
    bus.emit({
      type: "tree.changed",
      treeId: id(99),
      generation: 2,
      topicIds: [R],
      changeSetId: null
    });
    await settle();
    expect(fake.calls.tree.length).toBeGreaterThan(trees);
    expect(fake.calls.history.length).toBe(histories);
    bus.emit({ type: "view.changed" });
    await settle();
    expect(fake.calls.history.length).toBeGreaterThan(histories);
    stop();
    expect(bus.listening("tree.changed")).toBe(0);
    expect(bus.listening("view.changed")).toBe(0);
    expect(bus.listening("object.changed")).toBe(0);
  });

  it("gathers object.changed events and reads the branches in view once the burst settles", async () => {
    vi.useFakeTimers();
    try {
      const fake = sample();
      const store = new TopicNavigatorStore(fake.api);
      store.setActive(true);
      await vi.advanceTimersByTimeAsync(0);
      const bus = createFakeAppEvents();
      const stop = followNavigatorEvents(() => bus.api, store);
      expect(bus.listening("object.changed")).toBe(1);
      const note = (n: number, change: "created" | "updated" | "deleted") => ({
        type: "object.changed" as const,
        refs: [{ kind: "note" as const, id: id(1000 + n), change }]
      });
      // One event, then the same read once the debounce has passed: what one refresh costs.
      const first = fake.calls.tree.length;
      bus.emit(note(0, "created"));
      expect(fake.calls.tree.length).toBe(first);
      await vi.advanceTimersByTimeAsync(objectChangeDebounceMs - 1);
      expect(fake.calls.tree.length).toBe(first);
      await vi.advanceTimersByTimeAsync(2);
      const oneRefresh = fake.calls.tree.length - first;
      expect(oneRefresh).toBeGreaterThan(0);
      // A burst of 500 (an import) is one refresh, not 500.
      const before = fake.calls.tree.length;
      for (let n = 1; n <= 500; n += 1) bus.emit(note(n, n % 2 === 0 ? "created" : "deleted"));
      await vi.advanceTimersByTimeAsync(objectChangeDebounceMs * 3);
      expect(fake.calls.tree.length - before).toBe(oneRefresh);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads at the latest objectChangeMaxWaitMs after the first event of a steady stream", async () => {
    vi.useFakeTimers();
    try {
      const fake = sample();
      const store = new TopicNavigatorStore(fake.api);
      store.setActive(true);
      await vi.advanceTimersByTimeAsync(0);
      const bus = createFakeAppEvents();
      const stop = followNavigatorEvents(() => bus.api, store);
      const before = fake.calls.tree.length;
      // An event every 100 ms: the trailing debounce alone would never fire while it lasts.
      let n = 0;
      const emit = () =>
        bus.emit({
          type: "object.changed",
          refs: [{ kind: "note", id: id(2000 + n++), change: "created" }]
        });
      emit();
      for (let at = 100; at < objectChangeMaxWaitMs - 100; at += 100) {
        await vi.advanceTimersByTimeAsync(100);
        emit();
      }
      expect(fake.calls.tree.length).toBe(before);
      await vi.advanceTimersByTimeAsync(200);
      expect(fake.calls.tree.length).toBeGreaterThan(before);
      // The next burst starts its own wait, and is read again within it.
      const after = fake.calls.tree.length;
      emit();
      await vi.advanceTimersByTimeAsync(objectChangeDebounceMs + 10);
      expect(fake.calls.tree.length).toBeGreaterThan(after);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves no timer behind: setActive(false) and dispose() cancel a pending read", async () => {
    vi.useFakeTimers();
    try {
      for (const stopHow of ["hide", "dispose"] as const) {
        const fake = sample();
        const store = new TopicNavigatorStore(fake.api);
        store.setActive(true);
        await vi.advanceTimersByTimeAsync(0);
        const bus = createFakeAppEvents();
        const stop = followNavigatorEvents(() => bus.api, store);
        const before = fake.calls.tree.length;
        bus.emit({
          type: "object.changed",
          refs: [{ kind: "topic", id: id(9), change: "created" }]
        });
        expect(vi.getTimerCount(), stopHow).toBeGreaterThan(0);
        if (stopHow === "hide") store.setActive(false);
        else store.dispose();
        expect(vi.getTimerCount(), stopHow).toBe(0);
        await vi.advanceTimersByTimeAsync(objectChangeMaxWaitMs * 2);
        expect(fake.calls.tree.length, stopHow).toBe(before);
        stop();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores what the tree does not draw: a note's own edits, a question, a source", async () => {
    vi.useFakeTimers();
    try {
      const fake = sample();
      const store = new TopicNavigatorStore(fake.api);
      store.setActive(true);
      await vi.advanceTimersByTimeAsync(0);
      const bus = createFakeAppEvents();
      const stop = followNavigatorEvents(() => bus.api, store);
      const trees = fake.calls.tree.length;
      bus.emit({ type: "object.changed", refs: [{ kind: "note", id: id(71), change: "updated" }] });
      bus.emit({
        type: "object.changed",
        refs: [{ kind: "question", id: id(70), change: "created" }]
      });
      bus.emit({
        type: "object.changed",
        refs: [{ kind: "source", id: id(72), change: "created" }]
      });
      await vi.advanceTimersByTimeAsync(objectChangeDebounceMs * 3);
      expect(fake.calls.tree.length).toBe(trees);
      // A topic made, or a batch too big to list that names notes, is drawn.
      bus.emit({
        type: "object.changed",
        refs: [{ kind: "topic", id: id(73), change: "created" }]
      });
      await vi.advanceTimersByTimeAsync(objectChangeDebounceMs * 2);
      expect(fake.calls.tree.length).toBeGreaterThan(trees);
      const afterTopic = fake.calls.tree.length;
      bus.emit({ type: "object.changed", overflow: true, kinds: ["note"] });
      await vi.advanceTimersByTimeAsync(objectChangeDebounceMs * 2);
      expect(fake.calls.tree.length).toBeGreaterThan(afterTopic);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("never moves the tree: no scroll, no branch opened or closed, from object.changed or an unrelated push", async () => {
    vi.useFakeTimers();
    try {
      const fake = sample();
      const store = new TopicNavigatorStore({
        ...fake.api,
        locate: async () => ({
          object: { kind: "note" as const, id: noteLeaf(61).id, title: "Note 61" },
          primaryPath: [
            { kind: "topic" as const, id: R, title: "" },
            { kind: "topic" as const, id: A, title: "Memory" },
            { kind: "topic" as const, id: A2, title: "Replications" },
            { kind: "note" as const, id: noteLeaf(61).id, title: "Note 61" }
          ],
          alsoIn: [],
          citedBy: [],
          counts: { alsoIn: 0, citedBy: 0, notes: 0, passages: 1, children: 0 }
        })
      });
      store.setActive(true);
      await vi.advanceTimersByTimeAsync(0);
      await store.follow({ kind: "note", id: noteLeaf(61).id });
      const followed = store.getSnapshot();
      expect(followed.focus?.topicId).toBe(A2);
      // The person collapses an ancestor and scrolls away.
      store.collapse(A);
      const token = store.getSnapshot().reveal?.token;
      const bus = createFakeAppEvents();
      const stop = followNavigatorEvents(() => bus.api, store);
      bus.emit({ type: "object.changed", refs: [{ kind: "note", id: id(99), change: "created" }] });
      await vi.advanceTimersByTimeAsync(objectChangeDebounceMs * 3);
      // A push that names the held topic: the object is still there, so nothing follows again.
      store.handleChanged({ topicIds: [A2] });
      await vi.advanceTimersByTimeAsync(10);
      const after = store.getSnapshot();
      expect(after.reveal?.token).toBe(token);
      expect(after.expanded.has(A)).toBe(false);
      expect(after.focus).toEqual(followed.focus);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a switch of the open note leaves the tree as it is (F7 finding 10)", () => {
  /** `objects.locate` for a note placed directly in Memory. */
  const inMemory = (note: ReturnType<typeof noteLeaf>) => async () => ({
    object: { kind: "note" as const, id: note.id, title: note.title },
    primaryPath: [
      { kind: "topic" as const, id: R, title: "" },
      { kind: "topic" as const, id: A, title: "Memory" },
      { kind: "note" as const, id: note.id, title: note.title }
    ],
    alsoIn: [],
    citedBy: [],
    counts: { alsoIn: 0, citedBy: 0, notes: 0, passages: 1, children: 0 }
  });
  const memoryWith = () => {
    const fake = sample();
    fake.topics.get(A)!.leaves = manyLeaves(10);
    return fake;
  };
  const leavesOf = (store: TopicNavigatorStore) => {
    const snapshot = store.getSnapshot();
    return topicRows(snapshot.branches, snapshot.expanded, null, snapshot.focus)
      .filter((row) => row.parentKey === `t:${A}` && (row.type === "leaf" || row.type === "more"))
      .map((row) => row.key);
  };

  it("keeps the list the person sees whole: only the mark moves", async () => {
    const fake = memoryWith();
    let locate = inMemory(noteLeaf(4));
    const store = new TopicNavigatorStore({ ...fake.api, locate: () => locate() });
    store.setActive(true);
    await settle();
    store.expand(A);
    await settle();
    const before = leavesOf(store);
    await store.follow({ kind: "note", id: noteLeaf(4).id });
    expect(store.getSnapshot().focus?.around).toBeNull();
    expect(leavesOf(store)).toEqual(before);
    // Another note the person sees in that list.
    locate = inMemory(noteLeaf(3));
    await store.follow({ kind: "note", id: noteLeaf(3).id });
    expect(store.getSnapshot().focus).toMatchObject({ id: noteLeaf(3).id, around: null });
    expect(leavesOf(store)).toEqual(before);
  });

  it("keeps a window where it is while the new note is one of its leaves, and cuts it anew outside", async () => {
    const fake = memoryWith();
    let locate = inMemory(noteLeaf(4));
    const store = new TopicNavigatorStore({ ...fake.api, locate: () => locate() });
    store.setActive(true);
    await settle();
    // The follow opens Memory itself: the window around note 4 among the leaves read (2, 3, 4 and
    // the rest in one row).
    await store.follow({ kind: "note", id: noteLeaf(4).id });
    const window = leavesOf(store);
    expect(window.filter((key) => key.startsWith("l:"))).toHaveLength(3);
    // A note of the window: it stays as it is.
    locate = inMemory(noteLeaf(3));
    await store.follow({ kind: "note", id: noteLeaf(3).id });
    expect(store.getSnapshot().focus?.around).toEqual({ kind: "note", id: noteLeaf(4).id });
    expect(leavesOf(store)).toEqual(window);
    locate = inMemory(noteLeaf(9));
    await store.follow({ kind: "note", id: noteLeaf(9).id });
    expect(leavesOf(store)).not.toEqual(window);
    expect(leavesOf(store).some((key) => key.includes(noteLeaf(9).id))).toBe(true);
  });
});
