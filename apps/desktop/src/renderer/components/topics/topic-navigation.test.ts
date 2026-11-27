import { describe, expect, it } from "vitest";
import {
  appendNodes,
  ancestorsToOpen,
  branchDataFromTree,
  emptyBranch,
  isExpandableRow,
  leafRowKey,
  mergeChange,
  navigationAction,
  nodeNotes,
  navLineHeight,
  navOverscan,
  navRowHeight,
  noChange,
  openPathKeys,
  placeRows,
  rootAwaitsTree,
  rootBranchKey,
  rootState,
  rovingKey,
  rowTops,
  topicRows,
  touchedBranches,
  unreadOpenTopics,
  unnamedKey,
  unsortedKey,
  unsortedRows,
  viewportByTops,
  viewportRows,
  visibleBranchKeys,
  windowIndexes,
  withItemsPage,
  type Branch,
  type NavRow,
  type PlaceEntry
} from "./topic-navigation";
import { id, nodeSummary, noteLeaf, sourceLeaf } from "./topic-fixtures";

const root = nodeSummary({
  id: id(1),
  title: null,
  items: 40,
  directItems: 3,
  unsorted: 3,
  children: 2
});
const areaA = nodeSummary({
  id: id(2),
  parentId: id(1),
  title: "Memory",
  items: 30,
  directItems: 6,
  children: 2
});
const areaB = nodeSummary({ id: id(3), parentId: id(1), title: "Literature", items: 7 });
const sub = nodeSummary({ id: id(4), parentId: id(2), title: "Decay", items: 9, directItems: 9 });
const leafless = nodeSummary({ id: id(5), parentId: id(2), title: "Empty", items: 0 });

const branch = (
  parent: typeof root,
  nodes: readonly (typeof root)[],
  extra: Partial<Parameters<typeof branchDataFromTree>[0]> = {}
): Branch =>
  emptyBranch(
    "ready",
    branchDataFromTree({
      generation: 1,
      parent,
      nodes: [...nodes],
      items: [],
      moreItems: 0,
      unsorted: parent.unsorted,
      nextCursor: null,
      ...extra
    })
  );

const branches = (entries: Array<[string, Branch]>) => new Map(entries);

describe("the topic rows", () => {
  const loaded = branches([
    [rootBranchKey, branch(root, [areaA, areaB])],
    [
      areaA.id,
      branch(areaA, [sub, leafless], {
        items: [noteLeaf(1), sourceLeaf(2, { unsorted: true })],
        moreItems: 4,
        nextCursor: "next"
      })
    ]
  ]);

  it("lists the areas first and nothing below them while they are closed", () => {
    const rows = topicRows(loaded, new Set());
    expect(rows.map((row) => row.key)).toEqual([`t:${areaA.id}`, `t:${areaB.id}`]);
    expect(rows.every((row) => row.level === 1 && row.parentKey === null)).toBe(true);
    expect(rows.map((row) => [row.posInSet, row.setSize])).toEqual([
      [1, 2],
      [2, 2]
    ]);
    const first = rows[0]!;
    expect(first.type === "topic" && first.expandable).toBe(true);
    // A topic with no subtopics and no leaves has nothing to open.
    expect(
      isExpandableRow(topicRows(branches([[rootBranchKey, branch(root, [areaB])]]), new Set())[0]!)
    ).toBe(false);
  });

  it("lists an open topic's subtopics, then a row for more of them, then its leaves and the rest", () => {
    const rows = topicRows(loaded, new Set([areaA.id]));
    expect(rows.map((row) => row.type)).toEqual([
      "topic",
      "topic",
      "topic",
      "more",
      "leaf",
      "leaf",
      "more",
      "topic"
    ]);
    const inside = rows.slice(1, 7);
    expect(inside.every((row) => row.level === 2 && row.parentKey === `t:${areaA.id}`)).toBe(true);
    expect(inside.map((row) => [row.posInSet, row.setSize])).toEqual([
      [1, 6],
      [2, 6],
      [3, 6],
      [4, 6],
      [5, 6],
      [6, 6]
    ]);
    const more = rows[6] as Extract<NavRow, { type: "more" }>;
    expect(more).toMatchObject({ what: "items", remaining: 4, parentId: areaA.id });
    // The leaf that waits at an internal topic is marked; the other is not.
    expect(
      rows.filter((row) => row.type === "leaf").map((row) => row.type === "leaf" && row.waiting)
    ).toEqual([false, true]);
  });

  it("shows a loading row while a branch is read and a retry row when it failed", () => {
    const loading = branches([
      [rootBranchKey, branch(root, [areaA])],
      [areaA.id, emptyBranch("loading")]
    ]);
    expect(topicRows(loading, new Set([areaA.id])).map((row) => row.type)).toEqual([
      "topic",
      "status"
    ]);
    const failed = branches([
      [rootBranchKey, branch(root, [areaA])],
      [areaA.id, emptyBranch("error")]
    ]);
    const rows = topicRows(failed, new Set([areaA.id]));
    expect(rows[1]).toMatchObject({ type: "status", state: "error", parentId: areaA.id, level: 2 });
    // An open topic whose branch is not even requested yet reads as loading.
    const unread = branches([[rootBranchKey, branch(root, [areaA])]]);
    expect(topicRows(unread, new Set([areaA.id]))[1]).toMatchObject({
      type: "status",
      state: "loading"
    });
  });

  it("keeps the rows of a branch whose refresh is running", () => {
    const refreshing = branches([
      [rootBranchKey, emptyBranch("loading", branch(root, [areaA, areaB]).data)]
    ]);
    expect(topicRows(refreshing, new Set())).toHaveLength(2);
    expect(topicRows(new Map(), new Set())).toEqual([]);
  });

  it("gives every leaf of one parent a distinct key, even a note that also appears there", () => {
    const both = branches([
      [rootBranchKey, branch(root, [areaA])],
      [
        areaA.id,
        branch(areaA, [], {
          items: [noteLeaf(1), noteLeaf(1, { role: "secondary" })]
        })
      ]
    ]);
    const keys = topicRows(both, new Set([areaA.id])).map((row) => row.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("the Unsorted group", () => {
  const data = branches([
    [rootBranchKey, branch(root, [areaA], { items: [sourceLeaf(1), noteLeaf(2)], moreItems: 1 })]
  ]);

  it("shows one row with the count of the root's own items", () => {
    expect(unsortedRows(data, new Set())).toMatchObject([
      { type: "unsorted", key: unsortedKey, count: 3, expanded: false, level: 1 }
    ]);
  });

  it("lists the leaves and a row for the rest when it is open", () => {
    const rows = unsortedRows(data, new Set([unsortedKey]));
    expect(rows.map((row) => row.type)).toEqual(["unsorted", "leaf", "leaf", "more"]);
    expect(rows.slice(1).every((row) => row.level === 2 && row.parentKey === unsortedKey)).toBe(
      true
    );
    expect(rows.slice(1).map((row) => [row.posInSet, row.setSize])).toEqual([
      [1, 3],
      [2, 3],
      [3, 3]
    ]);
    // Everything in the group waits, so no leaf carries the marker.
    expect(
      rows.filter((row) => row.type === "leaf").some((row) => row.type === "leaf" && row.waiting)
    ).toBe(false);
  });

  it("counts the notes with no place, as Home does, when the read gives them", () => {
    // Three items wait on the root; two are current notes (a source or a replaced note is the third).
    const split = branches([[rootBranchKey, branch({ ...root, directNoteItems: 2 }, [areaA])]]);
    expect(unsortedRows(split, new Set())).toMatchObject([{ type: "unsorted", count: 2 }]);
  });

  it("is absent when nothing waits at the root", () => {
    const none = branches([[rootBranchKey, branch({ ...root, unsorted: 0 }, [areaA])]]);
    expect(unsortedRows(none, new Set())).toEqual([]);
    expect(unsortedRows(new Map(), new Set())).toEqual([]);
  });
});

// Gate U2, the interactions' first reading (j1/05): while a first import settles, the engine has
// not named its topics yet and the tree drew five identical "Tópico sem nome" rows. Unnamed
// siblings now fold into one quiet row that counts them and what they hold.
describe("the topics not named yet", () => {
  const unnamed = (n: number, items: number) =>
    nodeSummary({
      id: id(n),
      parentId: id(1),
      title: null,
      nameState: "unnamed",
      items,
      directItems: items
    });
  const tree = (nodes: readonly (typeof root)[]) =>
    branches([[rootBranchKey, branch(root, nodes)]]);
  const fold = unnamedKey(rootBranchKey);

  it("fold, when several, into one row that counts them and their items, after the named ones", () => {
    const rows = topicRows(
      tree([unnamed(11, 13), areaA, unnamed(12, 17), unnamed(13, 6)]),
      new Set()
    );
    expect(rows.map((row) => row.type)).toEqual(["topic", "unnamed"]);
    expect(rows[1]).toMatchObject({
      key: fold,
      topicIds: [id(11), id(12), id(13)],
      items: 36,
      expanded: false,
      level: 1,
      posInSet: 2,
      setSize: 2
    });
    expect(isExpandableRow(rows[1]!)).toBe(true);
  });

  it("open to their own rows, one level in, when the person opens the fold", () => {
    const rows = topicRows(tree([unnamed(11, 13), unnamed(12, 17)]), new Set([fold]));
    expect(rows.map((row) => [row.type, row.level, row.parentKey])).toEqual([
      ["unnamed", 1, null],
      ["topic", 2, fold],
      ["topic", 2, fold]
    ]);
    expect(rows.slice(1).map((row) => [row.posInSet, row.setSize])).toEqual([
      [1, 2],
      [2, 2]
    ]);
  });

  it("open on their own when the tree must show what is inside: an open branch or the open topic", () => {
    const nodes = [unnamed(11, 13), unnamed(12, 17)];
    expect(topicRows(tree(nodes), new Set([id(12)]))[0]).toMatchObject({ expanded: true });
    expect(topicRows(tree(nodes), new Set(), null, null, id(11))[0]).toMatchObject({
      expanded: true
    });
    expect(
      topicRows(tree(nodes), new Set(), null, { topicId: id(12), kind: "note", id: id(90) })[0]
    ).toMatchObject({ expanded: true });
  });

  it("keep a lone unnamed topic as its own row: one row is no repetition", () => {
    const rows = topicRows(tree([areaA, unnamed(11, 13)]), new Set());
    expect(rows.map((row) => row.type)).toEqual(["topic", "topic"]);
    expect(rows.some((row) => row.type === "unnamed")).toBe(false);
  });

  it("are no fold at all when every topic has a name", () => {
    const rows = topicRows(tree([areaA, areaB]), new Set());
    expect(rows.map((row) => row.type)).toEqual(["topic", "topic"]);
  });

  it("let a topic leave the fold once it is named, and the fold goes when one is left", () => {
    const named = { ...unnamed(12, 17), title: "Serial position", nameState: "named" as const };
    const two = topicRows(tree([unnamed(11, 13), named, unnamed(13, 6)]), new Set());
    expect(two.map((row) => row.type)).toEqual(["topic", "unnamed"]);
    expect(two[0]).toMatchObject({ type: "topic", node: { id: id(12) } });
    expect(two[1]).toMatchObject({ topicIds: [id(11), id(13)], items: 19 });
    const one = topicRows(tree([unnamed(11, 13), named]), new Set());
    expect(one.map((row) => row.type)).toEqual(["topic", "topic"]);
  });
});

describe("the places", () => {
  const place = (n: number): PlaceEntry => ({
    address: `memora://note/${id(n)}`,
    kind: "note",
    id: id(n),
    title: `Note ${n}`,
    pinned: false,
    count: null,
    health: null,
    management: null,
    source: { sourceItemId: id(100 + n) }
  });

  it("numbers a flat list of entries", () => {
    const rows = placeRows([place(1), place(2)], "recents");
    expect(rows.map((row) => [row.level, row.posInSet, row.setSize, row.parentKey])).toEqual([
      [1, 1, 2, null],
      [1, 2, 2, null]
    ]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(2);
    expect(placeRows([], "pinned")).toEqual([]);
  });
});

describe("keys", () => {
  const rows = topicRows(
    branches([
      [rootBranchKey, branch(root, [areaA, areaB])],
      [areaA.id, branch(areaA, [sub], { items: [noteLeaf(1)] })]
    ]),
    new Set([areaA.id])
  );
  // Memory (open), Decay, Note 1, Literature (leaf-less)
  const at = (key: string, index: number) => navigationAction(rows, index, key);

  it("moves with the arrows, Home and End and stops at the ends", () => {
    expect(at("ArrowDown", 0)).toEqual({ type: "focus", key: rows[1]!.key });
    expect(at("ArrowUp", 1)).toEqual({ type: "focus", key: rows[0]!.key });
    expect(at("ArrowUp", 0)).toEqual({ type: "none" });
    expect(at("ArrowDown", rows.length - 1)).toEqual({ type: "none" });
    expect(at("Home", 2)).toEqual({ type: "focus", key: rows[0]!.key });
    expect(at("End", 0)).toEqual({ type: "focus", key: rows.at(-1)!.key });
  });

  it("opens a closed branch with Right, enters an open one, and does nothing on a leaf", () => {
    const closed = topicRows(branches([[rootBranchKey, branch(root, [areaA, areaB])]]), new Set());
    expect(navigationAction(closed, 0, "ArrowRight")).toEqual({
      type: "expand",
      key: closed[0]!.key
    });
    expect(at("ArrowRight", 0)).toEqual({ type: "focus", key: rows[1]!.key });
    expect(at("ArrowRight", 2)).toEqual({ type: "none" });
    expect(at("ArrowRight", 3)).toEqual({ type: "none" });
  });

  it("closes an open branch with Left and goes to the parent from anything else", () => {
    expect(at("ArrowLeft", 0)).toEqual({ type: "collapse", key: rows[0]!.key });
    expect(at("ArrowLeft", 2)).toEqual({ type: "focus", key: rows[0]!.key });
    expect(at("ArrowLeft", 3)).toEqual({ type: "none" });
  });

  it("opens the row's object with Enter and Space, and ignores other keys", () => {
    expect(at("Enter", 1)).toEqual({ type: "activate", key: rows[1]!.key });
    expect(at(" ", 2)).toEqual({ type: "activate", key: rows[2]!.key });
    expect(at("a", 1)).toEqual({ type: "none" });
    expect(at("Tab", 1)).toEqual({ type: "none" });
    expect(navigationAction(rows, 99, "ArrowDown")).toEqual({ type: "none" });
  });

  it("keeps one tab stop: the remembered row while it exists, else the first", () => {
    expect(rovingKey(rows, rows[2]!.key)).toBe(rows[2]!.key);
    expect(rovingKey(rows, "t:gone")).toBe(rows[0]!.key);
    expect(rovingKey(rows, null)).toBe(rows[0]!.key);
    expect(rovingKey([], "x")).toBeNull();
  });
});

describe("windowing", () => {
  it("finds the rows between two pixel positions, clamped to the list", () => {
    expect(viewportRows(0, 280, 1000)).toEqual({ first: 0, end: 10 });
    expect(viewportRows(56, 84, 1000)).toEqual({ first: 2, end: 5 });
    // The list starts below the top of the visible area.
    expect(viewportRows(-200, 400, 1000)).toEqual({ first: 0, end: 8 });
    expect(viewportRows(-500, 400, 1000)).toEqual({ first: 0, end: 0 });
    expect(viewportRows(10_000_000, 400, 100)).toEqual({ first: 100, end: 100 });
    expect(viewportRows(0, 280, 4)).toEqual({ first: 0, end: 4 });
    expect(navRowHeight).toBe(28);
  });

  it("draws the viewport with an overscan and the rows that must exist", () => {
    expect(windowIndexes(100, { first: 20, end: 30 }, 5)).toEqual(
      Array.from({ length: 20 }, (_, n) => 15 + n)
    );
    expect(windowIndexes(100, { first: 0, end: 3 }, 2)).toEqual([0, 1, 2, 3, 4]);
    expect(windowIndexes(100, { first: 98, end: 100 }, 3)).toEqual([95, 96, 97, 98, 99]);
    // The focused row far away is still drawn; one that is not in the list is not.
    expect(windowIndexes(100, { first: 0, end: 2 }, 0, [60, -1, 100])).toEqual([0, 1, 60]);
    expect(windowIndexes(0, { first: 0, end: 0 }, 5)).toEqual([]);
  });

  it("draws a bounded number of rows for a very long list", () => {
    const view = viewportRows(14_000, 700, 5_000);
    expect(windowIndexes(5_000, view, 10, [0]).length).toBeLessThanOrEqual(26 + 20 + 1);
  });
});

describe("the open row and its ancestors", () => {
  const open = branches([
    [rootBranchKey, branch(root, [areaA, areaB])],
    [areaA.id, branch(areaA, [sub, leafless], { items: [noteLeaf(1)] })]
  ]);
  const rows = topicRows(open, new Set([areaA.id]));

  it("are the rows that show their whole name: the open topic and each ancestor above it", () => {
    expect([...openPathKeys(rows, sub.id)]).toEqual([`t:${sub.id}`, `t:${areaA.id}`]);
    expect([...openPathKeys(rows, areaB.id)]).toEqual([`t:${areaB.id}`]);
    expect(openPathKeys(rows, null).size).toBe(0);
    expect(openPathKeys(rows, id(99)).size).toBe(0);
  });

  it("make their rows taller by a line each, and the rows below follow", () => {
    const wrapped = new Set([`t:${areaA.id}`]);
    const plain = rowTops(rows, () => 1);
    expect(plain.tops).toEqual(rows.map((_, index) => index * navRowHeight));
    const placed = rowTops(rows, (row) => (wrapped.has(row.key) ? 2 : 1));
    expect(placed.tops[0]).toBe(0);
    expect(placed.tops[1]).toBe(navRowHeight + navLineHeight);
    expect(placed.height).toBe(plain.height + navLineHeight);
    // A row never has fewer than one line.
    expect(rowTops(rows, () => 0).height).toBe(plain.height);
  });

  it("are found by their tops, so a tree of two-line topics draws every row in view", () => {
    // 200 topics on two lines each: 48 px a row, far from the 28 px the window counts in.
    const tall = Array.from({ length: 200 }, (_, index) => index * (navRowHeight + navLineHeight));
    // The viewport from 2,800 to 3,360 px, as the row window reports it (28 px steps).
    const view = viewportByTops(tall, { first: 100, end: 120 });
    expect(view.first).toBe(Math.floor(2800 / 48));
    expect(view.end).toBe(Math.ceil(3360 / 48));
    const drawn = windowIndexes(tall.length, view, navOverscan);
    for (let top = 2800; top < 3360; top += 8) {
      const index = Math.floor(top / (navRowHeight + navLineHeight));
      expect(drawn, `row at ${top}px`).toContain(index);
    }
    expect(viewportByTops([], { first: 0, end: 40 })).toEqual({ first: 0, end: 0 });
    expect(viewportByTops([0, 28, 56], { first: 0, end: 40 })).toEqual({ first: 0, end: 3 });
  });
});

describe("the tree that follows an open note", () => {
  const items = [1, 2, 3, 4, 5].map((n) => noteLeaf(n));
  // Memory holds 23 leaves of its own (5 read, 18 not) and Decay's 9.
  const memory = { ...areaA, directItems: 23, items: 23 + sub.items, children: 1 };
  const focused = branches([
    [rootBranchKey, branch(root, [memory, areaB])],
    [areaA.id, branch(memory, [sub], { items, moreItems: 18 })]
  ]);
  const focus = { topicId: areaA.id, kind: "note" as const, id: items[3]!.id };

  it("draws a window under its topic: the open leaf, its two neighbours and 'more'", () => {
    const rows = topicRows(focused, new Set([areaA.id]), null, focus);
    const leaves = rows.filter((row) => row.type === "leaf");
    expect(leaves.map((row) => row.type === "leaf" && row.leaf.id)).toEqual([
      items[2]!.id,
      items[3]!.id,
      items[4]!.id
    ]);
    const more = rows.find((row) => row.type === "more");
    // Two peeked leaves left out and the 18 never read: the topic's page lists them.
    expect(more).toMatchObject({ what: "items", remaining: 20, window: true, parentId: areaA.id });
    // Without an open leaf the branch shows its peek, and "more" reads the next page.
    const plain = topicRows(focused, new Set([areaA.id]));
    expect(plain.filter((row) => row.type === "leaf")).toHaveLength(5);
    expect(plain.find((row) => row.type === "more")).not.toHaveProperty("window");
  });

  it("keeps the first leaf's window at three rows", () => {
    const first = { ...focus, id: items[0]!.id };
    const rows = topicRows(focused, new Set([areaA.id]), null, first);
    expect(rows.filter((row) => row.type === "leaf")).toHaveLength(3);
  });

  it("sets the open leaf and every ancestor apart, by its key", () => {
    const rows = topicRows(focused, new Set([areaA.id]), null, focus);
    const key = leafRowKey(areaA.id, items[3]!);
    expect(rows.some((row) => row.key === key)).toBe(true);
    expect([...openPathKeys(rows, null, focus)]).toEqual([key, `t:${areaA.id}`]);
  });
});

describe("the open topic's numbers", () => {
  // Gate U2, 11-17 (findings 21, 54): a topic of 23 notes and 1 source, with one more note placed
  // there only as "also in". Its row said 24, its fold row "25 itens no painel", and the window
  // under an open note 3 rows plus "mais 22 no tópico".
  const own = [...Array.from({ length: 23 }, (_, n) => noteLeaf(n + 1)), sourceLeaf(30)];
  const alsoHere = noteLeaf(40, { role: "secondary" });
  const topic = nodeSummary({
    id: id(6),
    parentId: id(1),
    title: "Replication",
    items: 24,
    directItems: 24
  });
  const rowCount = (rows: NavRow[], topicId: string) => {
    const row = rows.find((entry) => entry.key === `t:${topicId}`);
    return row?.type === "topic" ? row.node.items : null;
  };
  const tree = (items: readonly (typeof own)[number][], moreItems: number) =>
    branches([
      [rootBranchKey, branch(root, [topic, areaB])],
      [topic.id, branch(topic, [], { items: [...items], moreItems })]
    ]);
  // Every leaf read, and only the first page read: the numbers are the same.
  const reads = [tree([...own, alsoHere], 0), tree(own.slice(0, 12), 13)];

  it("gives the window's rows plus 'mais N no tópico' the row's count", () => {
    for (const read of reads) {
      const focus = { topicId: topic.id, kind: "note" as const, id: own[10]!.id };
      const rows = topicRows(read, new Set([topic.id]), null, focus);
      const leaves = rows.filter((row) => row.type === "leaf");
      const more = rows.find((row) => row.type === "more") as Extract<NavRow, { type: "more" }>;
      expect(more).toMatchObject({ window: true, remaining: 21 });
      expect(leaves.length + more.remaining!).toBe(rowCount(rows, topic.id));
      expect(leaves.some((row) => row.type === "leaf" && row.leaf.role === "secondary")).toBe(
        false
      );
    }
  });

  it("gives the fold row 'N itens no painel' the row's count", () => {
    for (const read of reads) {
      const rows = topicRows(read, new Set([topic.id]), null, null, topic.id);
      const fold = rows.find((row) => row.type === "more") as Extract<NavRow, { type: "more" }>;
      expect(fold).toMatchObject({ inPanel: true, remaining: 24 });
      expect(fold.remaining).toBe(rowCount(rows, topic.id));
      expect(rows.some((row) => row.type === "leaf")).toBe(false);
    }
    // A topic with subtopics: its fold row and its subtopics' rows make its count.
    const memory = { ...areaA, directItems: 21, items: 21 + sub.items, children: 1 };
    const rows = topicRows(
      branches([
        [rootBranchKey, branch(root, [memory])],
        [memory.id, branch(memory, [sub], { items: [noteLeaf(1), alsoHere], moreItems: 21 })]
      ]),
      new Set([memory.id]),
      null,
      null,
      memory.id
    );
    const fold = rows.find((row) => row.type === "more") as Extract<NavRow, { type: "more" }>;
    expect(fold.remaining! + (rowCount(rows, sub.id) ?? 0)).toBe(rowCount(rows, memory.id));
  });

  it("gives the plain list's own rows plus 'mais N' the row's count; 'also in' rows apart", () => {
    // Review of U2H-WORK: an expanded topic that is not the open one listed 12 rows and "mais 13"
    // under a row of 24 (the 13 counted the "also in" note).
    const plain = [
      ...reads,
      // Every own leaf read, the "also in" one not yet: nothing of the row's count is left.
      tree(own, 1)
    ];
    for (const read of plain) {
      const rows = topicRows(read, new Set([topic.id]));
      const leaves = rows.filter((row) => row.type === "leaf");
      const listed = leaves.filter((row) => row.type === "leaf" && row.leaf.role === "primary");
      const more = rows.find((row) => row.type === "more") as
        Extract<NavRow, { type: "more" }> | undefined;
      expect(more?.window).toBeUndefined();
      expect(listed.length + (more?.remaining ?? 0)).toBe(rowCount(rows, topic.id));
    }
    // The first page: 12 rows and "mais 12".
    const first = topicRows(reads[1]!, new Set([topic.id]));
    expect(first.find((row) => row.type === "more")).toMatchObject({ remaining: 12 });
    // All read: the "also in" row is listed with its role, counted by no number.
    const all = topicRows(reads[0]!, new Set([topic.id]));
    expect(all.filter((row) => row.type === "leaf")).toHaveLength(25);
    expect(all.some((row) => row.type === "more")).toBe(false);
  });
});

describe("pushed changes", () => {
  it("merges what was pushed, and a broad change absorbs the rest", () => {
    let pending = mergeChange(noChange, { topicIds: [id(1)] });
    pending = mergeChange(pending, { topicIds: [id(2)] });
    expect([...pending.ids]).toEqual([id(1), id(2)]);
    expect(mergeChange(pending, { topicIds: [] })).toBe(pending);
    const broad = mergeChange(pending, { topicIds: null });
    expect(broad.all).toBe(true);
    expect(mergeChange(broad, { topicIds: [id(3)] })).toBe(broad);
    expect(noChange.ids.size).toBe(0);
  });

  const tree = branches([
    [rootBranchKey, branch(root, [areaA, areaB])],
    [areaA.id, branch(areaA, [sub])],
    [areaB.id, branch(areaB, [])]
  ]);

  it("touches the branches that show a changed topic as their parent or as a child", () => {
    expect(touchedBranches(tree, { all: false, ids: new Set([sub.id]) })).toEqual([areaA.id]);
    expect(touchedBranches(tree, { all: false, ids: new Set([areaA.id]) }).sort()).toEqual(
      [rootBranchKey, areaA.id].sort()
    );
    expect(touchedBranches(tree, { all: false, ids: new Set([id(99)]) })).toEqual([]);
    expect(touchedBranches(tree, { all: true, ids: new Set() })).toHaveLength(3);
    // A branch that has no answer yet has nothing to compare.
    expect(
      touchedBranches(branches([[areaA.id, emptyBranch("loading")]]), { all: true, ids: new Set() })
    ).toEqual([]);
  });

  it("reads the root again on any change while it awaits its first tree", () => {
    const named = { all: false, ids: new Set([id(42)]) };
    // The root read found no tree ("being prepared"), or a tree with nothing in it (the empty box):
    // the first tree's change names topics the root never listed.
    const none = branches([[rootBranchKey, emptyBranch("ready")]]);
    const bare = nodeSummary({ id: id(1), title: null, items: 0, directItems: 0, children: 0 });
    const empty = branches([[rootBranchKey, branch(bare, [])]]);
    expect(rootAwaitsTree(none)).toBe(true);
    expect(rootAwaitsTree(empty)).toBe(true);
    expect(touchedBranches(none, named)).toEqual([rootBranchKey]);
    expect(touchedBranches(empty, named)).toEqual([rootBranchKey]);
    expect(touchedBranches(empty, { all: true, ids: new Set() })).toEqual([rootBranchKey]);
    expect([...visibleBranchKeys(none, new Set())]).toEqual([rootBranchKey]);
    // A first read still in flight may answer from before the change: it is read once more.
    expect(rootAwaitsTree(branches([[rootBranchKey, emptyBranch("loading")]]))).toBe(true);
    // Nothing pushed, nothing read; a failed root waits for its Try again.
    expect(touchedBranches(none, noChange)).toEqual([]);
    expect(rootAwaitsTree(branches([[rootBranchKey, emptyBranch("error")]]))).toBe(false);
    expect(rootAwaitsTree(new Map())).toBe(false);
    // A root with a tree is touched only through the topics it lists.
    expect(rootAwaitsTree(tree)).toBe(false);
    expect(touchedBranches(tree, named)).toEqual([]);
  });

  it("knows which branches are on screen: the root's and those of open topics that are shown", () => {
    expect([...visibleBranchKeys(tree, new Set())]).toEqual([rootBranchKey]);
    expect([...visibleBranchKeys(tree, new Set([areaA.id]))].sort()).toEqual(
      [rootBranchKey, areaA.id].sort()
    );
    // An open topic under a closed one is not on screen.
    expect([...visibleBranchKeys(tree, new Set([sub.id]))]).toEqual([rootBranchKey]);
  });

  it("finds the open, shown topics whose branch was never read", () => {
    expect(unreadOpenTopics(tree, new Set([areaA.id, sub.id]))).toEqual([sub.id]);
    expect(unreadOpenTopics(tree, new Set([sub.id]))).toEqual([]);
    expect(unreadOpenTopics(tree, new Set())).toEqual([]);
    expect(unreadOpenTopics(new Map(), new Set([areaA.id]))).toEqual([]);
  });
});

describe("paging", () => {
  const first = branchDataFromTree({
    generation: 2,
    parent: root,
    nodes: [areaA],
    items: [noteLeaf(1), noteLeaf(2)],
    moreItems: 3,
    unsorted: 0,
    nextCursor: "c1"
  });

  it("appends a page of subtopics once, whatever the page repeats", () => {
    const next = appendNodes(first, {
      generation: 3,
      parent: root,
      nodes: [areaA, areaB],
      items: [],
      moreItems: 0,
      unsorted: 0,
      nextCursor: null
    });
    expect(next.nodes.map((node) => node.id)).toEqual([areaA.id, areaB.id]);
    expect(next.nextCursor).toBeNull();
    expect(next.generation).toBe(3);
  });

  it("replaces the leaves with the first page, which repeats them, and appends the later ones", () => {
    const page = (ids: number[], nextCursor: string | null) => ({
      items: ids.map((n) => noteLeaf(n)),
      nextCursor
    });
    const one = withItemsPage(first, page([1, 2, 3], "c2"), true);
    expect(one.items.map((leaf) => leaf.title)).toEqual(["Note 1", "Note 2", "Note 3"]);
    // Five leaves were announced in all; two are left, and a cursor is kept.
    expect(one.moreItems).toBe(2);
    expect(one.itemsCursor).toBe("c2");
    const two = withItemsPage(one, page([3, 4, 5], null), false);
    expect(two.items).toHaveLength(5);
    expect(two.moreItems).toBe(0);
    expect(two.itemsCursor).toBeNull();
    // A cursor that is still set always leaves at least one to ask for.
    expect(withItemsPage(first, page([1, 2, 3, 4, 5, 6], "c9"), true).moreItems).toBe(1);
  });
});

describe("reaching a topic", () => {
  it("lists the topics to open: the ancestors without the root and without the topic itself", () => {
    const path = [id(1), id(2), id(4)].map((entry) => ({ id: entry, title: null }));
    expect(ancestorsToOpen(path, id(1))).toEqual([id(2)]);
    expect(ancestorsToOpen(path, null)).toEqual([id(1), id(2)]);
    expect(ancestorsToOpen(path.slice(0, 1), id(1))).toEqual([]);
    expect(ancestorsToOpen([], id(1))).toEqual([]);
  });

  it("reads the state of the root branch", () => {
    expect(rootState(undefined)).toBe("loading");
    expect(rootState(emptyBranch("loading"))).toBe("loading");
    expect(rootState(emptyBranch("error"))).toBe("error");
    expect(rootState(emptyBranch("ready"))).toBe("preparing");
    expect(rootState(branch({ ...root, items: 0, unsorted: 0 }, []))).toBe("empty");
    expect(rootState(branch({ ...root, items: 3 }, []))).toBe("tree");
    expect(rootState(branch(root, [areaA]))).toBe("tree");
    // A failed reload keeps showing the tree it had.
    expect(rootState({ ...branch(root, [areaA]), phase: "error" })).toBe("tree");
  });
});

describe("a topic's count", () => {
  it("is its notes, as Home and the Map print them: a placed source is an item, not a note", () => {
    // T233 V2: a branch of 40 notes and one placed source read 41 in the navigator.
    expect(nodeNotes({ items: 41, noteItems: 40 })).toBe(40);
    expect(nodeNotes({ items: 21, noteItems: 20 })).toBe(20);
    // An answer without the notes split says what it has.
    expect(nodeNotes({ items: 7 })).toBe(7);
  });
});
