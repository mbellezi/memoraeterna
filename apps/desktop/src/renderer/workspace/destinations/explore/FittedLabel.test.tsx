import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import type { NavRowOps } from "../../../components/topics/ops/nav-ops";
import { TopicNavTree } from "../../../components/topics/TopicNavTree";
import { id, nodeSummary, noteLeaf } from "../../../components/topics/topic-fixtures";
import {
  branchDataFromTree,
  emptyBranch,
  navOverscan,
  placeRows,
  rootBranchKey,
  topicRows,
  windowIndexes
} from "../../../components/topics/topic-navigation";
import {
  cachedMeasure,
  FittedLabel,
  fitInto,
  labelFitStats,
  WrappedLabel,
  wrapInto
} from "./FittedLabel";
import { countRoomFor } from "../../../components/topics/TopicNavRow";
import { fitAmong, fitDistinct, fitLabel, fitLinesBesideCount } from "./label-fit";

const tree = (count: number) => {
  const nodes = Array.from({ length: count }, (_, index) =>
    nodeSummary({
      id: id(10 + index),
      title: `Microbiologia dos alimentos fermentados, capítulo ${index}`,
      items: index,
      children: 0,
      directItems: 0,
      position: index
    })
  );
  return new Map([
    [
      rootBranchKey,
      emptyBranch(
        "ready",
        branchDataFromTree({
          generation: 1,
          parent: nodeSummary({ id: id(1), title: null, items: count, children: count }),
          nodes,
          items: [],
          moreItems: 0,
          unsorted: 0,
          nextCursor: null
        })
      )
    ]
  ]);
};

describe("the label of a row", () => {
  it("keeps the whole text for assistive technology and draws a fitted one", () => {
    const html = renderToString(<FittedLabel text="Microbiologia dos alimentos, cap. 3" />);
    expect(html).toContain('data-fit-label=""');
    expect(html).toContain('<span class="sr-only">Microbiologia dos alimentos, cap. 3</span>');
    expect(html).toContain('aria-hidden="true">Microbiologia dos alimentos, cap. 3</span>');
  });

  it("measures each distinct string once, however many rows share it", () => {
    let calls = 0;
    const measure = cachedMeasure((text) => {
      calls += 1;
      return [...text].length;
    });
    for (let row = 0; row < 50; row += 1)
      fitLabel("Temperatura controla a acidez final", measure, 17);
    const once = calls;
    for (let row = 0; row < 50; row += 1)
      fitLabel("Temperatura controla a acidez final", measure, 17);
    expect(calls).toBe(once);
    // A word-boundary fit tries a handful of forms, never one per character.
    expect(once).toBeLessThan(12);
  });
});

describe("a tree of about 3,000 topics", () => {
  it("fits only the rows its window draws", () => {
    const branches = tree(3000);
    const rows = topicRows(branches, new Set());
    expect(rows).toHaveLength(3000);
    const html = renderToString(
      <TopicNavTree
        t={createTranslator("pt-BR")}
        rows={rows}
        labelledBy="x"
        windowed
        selectedTopicId={null}
        onToggle={() => undefined}
        onActivate={() => undefined}
      />
    );
    // Topics wrap their names on up to three lines.
    const fitted = html.match(/data-wrap-label=""/gu)?.length ?? 0;
    // A screenful and its overscan: the first window, never the 3,000 rows.
    expect(fitted).toBeGreaterThan(0);
    expect(fitted).toBeLessThanOrEqual(60);
    expect(html).toContain("capítulo 0");
    expect(html).not.toContain("capítulo 2999");
  });
});

describe("the cost of fitting a tree of about 3,000 topics", () => {
  it("measures strings only for the rows of its window, a small constant each", () => {
    const rows = topicRows(tree(3000), new Set());
    const drawn = windowIndexes(rows.length, { first: 0, end: 40 }, navOverscan);
    expect(drawn.length).toBeLessThan(100);
    const font = "normal 400 14px sans-serif";
    const titles = rows.map((row) => (row.type === "topic" ? (row.node.title ?? "") : ""));
    const before = labelFitStats.measured;
    for (const index of drawn) fitInto(titles[index]!, font, 14, 120);
    const window = labelFitStats.measured - before;
    // A word-boundary fit tries a handful of forms for one label: never one per character.
    expect(window).toBeGreaterThan(0);
    expect(window).toBeLessThanOrEqual(drawn.length * 12);
    // The same widths again come from the cache: nothing is measured twice.
    for (const index of drawn) fitInto(titles[index]!, font, 14, 120);
    expect(labelFitStats.measured - before).toBe(window);
    // Fitting every row would cost about the whole tree: the window is what bounds it.
    const whole = labelFitStats.measured;
    for (const title of titles) fitInto(title, font, 14, 120);
    expect(labelFitStats.measured - whole).toBeGreaterThan(window * 10);
  });
});

describe("the cost of the three-line path of a tree of about 3,000 topics", () => {
  it("costs a small multiple of the two-line path, measured in the same process, and only for the window", () => {
    const rows = topicRows(tree(3000), new Set());
    const drawn = windowIndexes(rows.length, { first: 0, end: 40 }, navOverscan);
    const titles = rows.map((row) => (row.type === "topic" ? (row.node.title ?? "") : ""));
    // Each path has its own font key, so neither reads the other's measures from the cache.
    const cost = (font: string, lines: number, which: readonly number[]) => {
      const before = labelFitStats.measured;
      for (const index of which)
        wrapInto(titles[index]!, font, 14, 120, lines, 0, true, false, true);
      return labelFitStats.measured - before;
    };
    const two = cost("normal 400 14px serif", 2, drawn);
    const three = cost("normal 400 14px monospace", 3, drawn);
    expect(two).toBeGreaterThan(0);
    // The ratio to the two-line floor, never a wall-clock bound: a third line adds forms to try,
    // not a pass per character or per row of the tree.
    expect(three).toBeLessThanOrEqual(two * 3);
    expect(three).toBeLessThanOrEqual(drawn.length * 30);
    // The same widths again come from the cache: nothing is measured twice.
    expect(cost("normal 400 14px monospace", 3, drawn)).toBe(0);
    // Fitting every row would cost about the whole tree: the window is what bounds it.
    const whole = cost(
      "normal 400 14px fantasy",
      3,
      titles.map((_, index) => index)
    );
    expect(whole).toBeGreaterThan(three * 10);
  });
});

/** A topic with three notes as leaves, opened under the root of `tree(2)`. */
function withLeaves() {
  const branches = new Map(tree(2));
  const topicId = id(10);
  const root = branches.get(rootBranchKey)!.data!;
  branches.set(
    rootBranchKey,
    emptyBranch("ready", {
      ...root,
      nodes: root.nodes.map((node) => (node.id === topicId ? { ...node, directItems: 3 } : node))
    })
  );
  const leaves = [
    "A curva do esquecimento replicada por Ebbinghaus",
    "A replicação testa a generalidade da curva de Ebbinghaus",
    "O método da economia mede a retenção"
  ].map((title, n) => noteLeaf(n, { title }));
  branches.set(
    topicId,
    emptyBranch(
      "ready",
      branchDataFromTree({
        generation: 1,
        parent: nodeSummary({ id: topicId, title: "Replicação", items: 3, children: 0 }),
        nodes: [],
        items: leaves,
        moreItems: 0,
        unsorted: 0,
        nextCursor: null
      })
    )
  );
  return { rows: topicRows(branches, new Set([topicId])), leaves, topicId };
}

describe("the topics, the open row and its ancestors", () => {
  it("draw every topic's whole name on up to two lines; leaves are cut at word boundaries", () => {
    const { rows } = withLeaves();
    const html = renderToString(
      <TopicNavTree
        t={createTranslator("pt-BR")}
        rows={rows}
        labelledBy="x"
        windowed
        selectedTopicId={id(11)}
        onToggle={() => undefined}
        onActivate={() => undefined}
      />
    );
    // Two topics wrap (design record 5.3, step 3); the three notes are fitted on one line.
    expect(html.match(/data-wrap-label=""/gu)).toHaveLength(2);
    expect(html.match(/data-fit-label=""/gu)).toHaveLength(3);
    expect(html).toContain(
      '<span class="sr-only">Microbiologia dos alimentos fermentados, capítulo 1</span>'
    );
  });

  it("mark the open note like an open topic, and set its topic semibold", () => {
    const { rows, leaves, topicId } = withLeaves();
    const html = renderToString(
      <TopicNavTree
        t={createTranslator("pt-BR")}
        rows={rows}
        labelledBy="x"
        selectedTopicId={null}
        selectedLeaf={{ kind: "note", id: leaves[1]!.id }}
        onToggle={() => undefined}
        onActivate={() => undefined}
      />
    );
    const row = (key: string) =>
      new RegExp(`<div[^>]*data-nav-key="${key}"[^>]*>`, "u").exec(html)?.[0] ?? "";
    const open = row(`l:t:${topicId}:note:${leaves[1]!.id}:primary`);
    expect(open).toContain('aria-current="true"');
    expect(open).toContain("bg-accent-soft");
    // The open note's name wraps instead of being cut, like the open topic's.
    expect(html.match(/data-wrap-label=""/gu)).toHaveLength(3);
    // Its topic, the ancestor, is semibold without the fill; the other notes are plain.
    const parent = row(`t:${topicId}`);
    expect(parent).toContain("font-semibold");
    expect(parent).not.toContain("aria-current");
    expect(row(`l:t:${topicId}:note:${leaves[0]!.id}:primary`)).not.toContain("font-semibold");
  });

  it("pass each leaf its siblings, so a cut name never reads like theirs", () => {
    const { rows, leaves } = withLeaves();
    const measure = cachedMeasure((text) => [...text].length * 7);
    const drawn = leaves.map((leaf) =>
      fitDistinct(
        leaf.title,
        leaves.map((other) => other.title),
        measure,
        110
      )
    );
    expect(new Set(drawn.map((label) => label.text)).size).toBe(leaves.length);
    // Without the guard two of them end on the same tail alone.
    const plain = leaves.map((leaf) => fitLabel(leaf.title, measure, 110).text);
    expect(new Set(plain).size).toBeLessThan(leaves.length);
    expect(rows.filter((row) => row.type === "leaf")).toHaveLength(3);
  });

  it("lay a leaf out for a second line, which it takes when one cannot tell it from a sibling", () => {
    const { rows, leaves, topicId } = withLeaves();
    const html = renderToString(
      <TopicNavTree
        t={createTranslator("pt-BR")}
        rows={rows}
        labelledBy="x"
        selectedTopicId={null}
        onToggle={() => undefined}
        onActivate={() => undefined}
      />
    );
    const leafRow =
      new RegExp(
        `<div[^>]*data-nav-key="l:t:${topicId}:note:${leaves[0]!.id}:primary"[^>]*>`,
        "u"
      ).exec(html)?.[0] ?? "";
    // As tall as one line (28 px) until the label says it drew two; never a fixed 28 px box.
    expect(leafRow).toContain("min-h-7 items-start py-1");
    expect(leafRow).not.toContain("h-7 items-center");
    // The two live titles of screen 13 that one line drew alike at 960 (gate U2, 11-17).
    const window = [
      "Replication and Analysis of Ebbinghaus' Forgetting Curve",
      "Replicação da curva do esquecimento de Ebbinghaus",
      "Replicação da curva clássica do esquecimento de Ebbinghaus"
    ];
    const measure = cachedMeasure((text) => [...text].length * 6.5);
    const drawn = window.map((title) => fitAmong(title, window, measure, 136, 2).lines.join(" / "));
    expect(drawn.slice(1)).toEqual([
      // A head never ends on a function word ("do…"), gate U2 11-18.
      "Replicação da curva / do esquecimento…",
      "Replicação da curva / clássica…Ebbinghaus"
    ]);
  });

  it("give the actions button no width while it is hidden: it is drawn over the row's end", () => {
    const rows = topicRows(tree(1), new Set());
    const ops: NavRowOps = {
      renamingKey: null,
      invalid: false,
      busy: false,
      pinnedItems: new Set(),
      onStartRename: () => undefined,
      onCommitRename: () => undefined,
      onCancelRename: () => undefined,
      onOpenMenu: () => undefined
    };
    const html = renderToString(
      <TopicNavTree
        t={createTranslator("pt-BR")}
        rows={rows}
        labelledBy="x"
        selectedTopicId={null}
        ops={ops}
        onToggle={() => undefined}
        onActivate={() => undefined}
      />
    );
    const button = /<button[^>]*aria-haspopup="menu"[^>]*>/u.exec(html)?.[0] ?? "";
    expect(button).toContain("absolute top-1 right-1");
    expect(button).not.toContain("shrink-0");
  });

  it("show their count in the compact tier, the other rows only on hover and focus", () => {
    const rows = topicRows(tree(3), new Set());
    const draw = (quietCounts: boolean) =>
      renderToString(
        <TopicNavTree
          t={createTranslator("pt-BR")}
          rows={rows}
          labelledBy="x"
          selectedTopicId={id(11)}
          quietCounts={quietCounts}
          onToggle={() => undefined}
          onActivate={() => undefined}
        />
      );
    const onDemand = (html: string) =>
      html.match(/pointer-events-none absolute top-\[3px\]/gu)?.length ?? 0;
    // Three rows, one open: the open row keeps its count in the row, the two others show theirs on demand.
    expect(onDemand(draw(true))).toBe(2);
    expect(onDemand(draw(false))).toBe(0);
    // The overlay stays inside the 2 px focus ring: it never starts at the row's top or bottom edge.
    expect(draw(true)).not.toContain("absolute inset-y-0 ");
  });

  it("keep the on-demand count clear of the row's actions button", () => {
    const rows = topicRows(tree(3), new Set());
    const ops: NavRowOps = {
      renamingKey: null,
      invalid: false,
      busy: false,
      pinnedItems: new Set(),
      onStartRename: () => undefined,
      onCommitRename: () => undefined,
      onCancelRename: () => undefined,
      onOpenMenu: () => undefined
    };
    const draw = (withOps: boolean) =>
      renderToString(
        <TopicNavTree
          t={createTranslator("pt-BR")}
          rows={rows}
          labelledBy="x"
          selectedTopicId={id(11)}
          quietCounts
          ops={withOps ? ops : undefined}
          onToggle={() => undefined}
          onActivate={() => undefined}
        />
      );
    expect(draw(true)).toContain("right-8");
    expect(draw(true)).not.toContain("right-2 ");
    expect(draw(false)).not.toContain("right-8");
  });

  it("give the open topic's count back to its name before a word of it is left out", () => {
    const format = (value: number) => String(value);
    // The open row in the compact tier keeps its count in the row only while its name fits.
    expect(countRoomFor(24, format, { quiet: false })).toBeGreaterThan(0);
    expect(countRoomFor(24, format, { quiet: true })).toBe(0);
    expect(countRoomFor(null, format, { quiet: false })).toBe(0);
    // Live 960 (gate U2, 11-17): beside its count "Replicação / experimental…" was cut; with the
    // count's room back the whole name fits on two lines (design record 5.3, step 3).
    const measure = cachedMeasure((text) => [...text].length * 6);
    const room = countRoomFor(24, format, { quiet: false });
    const name = "Replicação experimental do esquecimento";
    const fitted = fitLinesBesideCount(name, measure, 140 - room, 2, room);
    expect(fitted).toMatchObject({ cut: false, countDropped: true });
    expect(fitted.lines).toEqual(["Replicação experimental", "do esquecimento"]);
  });

  it("wrap whole words: the rendered label keeps the full text", () => {
    const html = renderToString(<WrappedLabel text="Fermentação láctica de hortaliças" />);
    expect(html).toContain('data-wrap-label=""');
    expect(html).toContain("Fermentação láctica de hortaliças");
  });

  it("list a source's part in Recentes by keeping the part's name, never by clamping its end", () => {
    const place = (kind: "source" | "note", n: number, title: string) => ({
      address: `memora://${kind}/${id(n)}`,
      kind,
      id: id(n),
      title,
      pinned: false,
      count: null,
      health: null,
      management: null,
      source: { sourceItemId: id(n) }
    });
    const html = renderToString(
      <TopicNavTree
        t={createTranslator("pt-BR")}
        rows={placeRows(
          [
            place(
              "source",
              900,
              "Replication and Analysis of Ebbinghaus' Forgetting Curve › The forgetting curve"
            ),
            place("note", 901, "Replicação da curva do esquecimento › notas")
          ],
          "recents"
        )}
        labelledBy="x"
        wrapPlaces
        marksOpen={false}
        selectedTopicId={null}
        onToggle={() => undefined}
        onActivate={() => undefined}
      />
    );
    // The source's row is fitted by `partLines`; a note's title is never split at its "›".
    expect(html.match(/data-wrap-label=""/gu)).toHaveLength(2);
    expect(html.match(/data-keep-part=""/gu)).toHaveLength(1);
  });
});

describe("a hoisted tree", () => {
  it("starts at the hoisted topic: its subtopics are the top level", () => {
    const hoisted = id(2);
    const branches = new Map(tree(3));
    branches.set(
      hoisted,
      emptyBranch(
        "ready",
        branchDataFromTree({
          generation: 1,
          parent: nodeSummary({ id: hoisted, title: "Fermentação", items: 54, children: 2 }),
          nodes: [
            nodeSummary({ id: id(20), title: "Láctica", items: 18, children: 0, directItems: 0 }),
            nodeSummary({ id: id(21), title: "Alcoólica", items: 9, children: 0, directItems: 0 })
          ],
          items: [],
          moreItems: 0,
          unsorted: 0,
          nextCursor: null
        })
      )
    );
    const rows = topicRows(branches, new Set(), hoisted);
    expect(rows.map((row) => (row.type === "topic" ? row.node.title : row.type))).toEqual([
      "Láctica",
      "Alcoólica"
    ]);
    expect(rows.every((row) => row.level === 1)).toBe(true);
  });

  it("shows a loading row while the hoisted branch is read", () => {
    const rows = topicRows(tree(3), new Set(), id(99));
    expect(rows.map((row) => row.type)).toEqual(["status"]);
  });
});
