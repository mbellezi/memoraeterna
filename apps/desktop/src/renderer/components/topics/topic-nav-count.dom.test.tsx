// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { id, noteLeaf, nodeSummary, sourceLeaf } from "./topic-fixtures";
import {
  branchDataFromTree,
  emptyBranch,
  rootBranchKey,
  topicRows,
  type LeafFocus
} from "./topic-navigation";
import { TopicNavTree } from "./TopicNavTree";

// Gate U2, fifth reading: at 960 the open topic's row hid its count ("Replicação experimental / do
// esquecimento" took the count's room), though the design record keeps the count on the open row
// (§3, §5.3 step 2). It now sits at the end of the name's last line, where that line has room.
// Sixth reading: the rule had reached the open source leaf, whose count (its notes placed on this
// topic, 24) read as the source's size beside its page's "85 notas". It is the open TOPIC's rule:
// the open topic row, or the topic whose window holds the open leaf; a leaf keeps its count to
// hover and focus at every width.

let dom: TestDom;
/** The width every observed box reports; the test moves it as the count leaves the flow. */
let boxWidth = 0;
const observers = new Set<(entries: { contentRect: { width: number } }[]) => void>();

beforeEach(() => {
  dom = createTestDom();
  observers.clear();
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    writable: true,
    value: class {
      constructor(
        private readonly report: (entries: { contentRect: { width: number } }[]) => void
      ) {}
      observe() {
        observers.add(this.report);
        this.report([{ contentRect: { width: boxWidth } }]);
      }
      unobserve() {}
      disconnect() {
        observers.delete(this.report);
      }
    }
  });
});
afterEach(async () => {
  await dom.dispose();
});

const title = "Replicação experimental do esquecimento";
const topicId = id(11);
const source = sourceLeaf(1, {
  title: "Replication and Analysis of Ebbinghaus' Forgetting Curve",
  noteCount: 24
});
const note = noteLeaf(2, { title: "Replicação da curva do esquecimento de Ebbinghaus" });

/** A name whose last line, without the count, still fills the row. */
const crowded = "Replicação experimental esquecimentos prolongados";

function rows(focus: LeafFocus | null, name = title) {
  const node = nodeSummary({ id: topicId, title: name, items: 24, children: 0, directItems: 24 });
  const branches = new Map([
    [
      rootBranchKey,
      emptyBranch(
        "ready",
        branchDataFromTree({
          generation: 1,
          parent: nodeSummary({ id: id(1), title: null, items: 24, children: 1 }),
          nodes: [node],
          items: [],
          moreItems: 0,
          unsorted: 0,
          nextCursor: null
        })
      )
    ],
    [
      topicId,
      emptyBranch(
        "ready",
        branchDataFromTree({
          generation: 1,
          parent: node,
          nodes: [],
          items: [source, note],
          moreItems: 0,
          unsorted: 0,
          nextCursor: null
        })
      )
    ]
  ]);
  return topicRows(branches, new Set(focus ? [topicId] : []), null, focus);
}

async function draw({
  selected = false,
  leaf = null,
  compact,
  name = title
}: {
  selected?: boolean;
  leaf?: LeafFocus | null;
  compact: boolean;
  name?: string;
}) {
  await dom.render(
    <TopicNavTree
      t={createTranslator("pt-BR")}
      rows={rows(leaf, name)}
      labelledBy="x"
      selectedTopicId={selected ? topicId : null}
      selectedLeaf={leaf}
      quietCounts={compact}
      onToggle={() => undefined}
      onActivate={() => undefined}
    />
  );
}

/** The box grows by the count's room once the count leaves the flow, as the layout does. */
async function countLeavesTheFlow(width: number) {
  boxWidth = width;
  await dom.act(() => {
    for (const report of [...observers]) report([{ contentRect: { width } }]);
  });
}

const rowOf = (kind: "topic" | "note" | "source") =>
  [...dom.host.querySelectorAll('[role="treeitem"]')].find((row) =>
    row.textContent?.startsWith(
      kind === "topic" ? "Tópico:" : kind === "source" ? "Fonte:" : "Nota:"
    )
  ) as HTMLElement;

/** The count digits drawn in sight: not on demand (hover and focus only). */
const countInSight = (row: HTMLElement) =>
  [...row.querySelectorAll('span[aria-hidden="true"]')].find(
    (span) => /^\d+$/.test(span.textContent ?? "") && !span.className.includes("opacity-0")
  ) ?? null;

describe("the open row at the compact width", () => {
  it("keeps its count, at the end of the name's last line, when the name takes the count's room", async () => {
    // Beside its count the name needs three lines; without it, two: "…experimental / do esquecimento".
    boxWidth = 150;
    await draw({ selected: true, compact: false });
    await countLeavesTheFlow(180);
    const count = dom.host.querySelector("[data-count-at-end]");
    expect(count?.textContent).toBe("24");
    expect(count?.className).toContain("bottom-1");
    expect(count?.className).not.toContain("opacity-0");
  });

  it("leaves a closed row's count to hover and focus at the compact width, as before", async () => {
    boxWidth = 150;
    await draw({ compact: true });
    await countLeavesTheFlow(180);
    expect(dom.host.querySelector("[data-count-at-end]")).toBeNull();
    expect(countInSight(rowOf("topic"))).toBeNull();
  });
});

// Gate U2, sixth reading (live capture of a first import at 1440): "Procedimentos experimentais de
// / aprendizagem" was the one root row without its number among siblings that had theirs, because
// its first line took the count's room. A closed topic row now follows the open row's rule.
describe("a closed topic row whose name takes the count's room", () => {
  it("puts its count at the end of the name's last line, in the count column, when that line has room", async () => {
    boxWidth = 150;
    await draw({ compact: false });
    await countLeavesTheFlow(180);
    const row = rowOf("topic");
    expect(row.getAttribute("aria-current")).toBeNull();
    const count = row.querySelector("[data-count-at-end]");
    expect(count?.textContent).toBe("24");
    // Right-aligned on the last line, at the row's end like its siblings' counts.
    expect(count?.className).toContain("bottom-1");
    expect(count?.className).toContain("text-right");
    expect(count?.className).toContain("right-1.5");
    expect(row.className).toContain("pr-1.5");
    expect(count?.className).not.toContain("opacity-0");
    expect(row.textContent).toContain("Itens: 24");
  });

  it("leaves its count to hover and focus when the last line has no room for it", async () => {
    boxWidth = 150;
    await draw({ compact: false, name: crowded });
    await countLeavesTheFlow(180);
    const row = rowOf("topic");
    expect(row.querySelector("[data-count-at-end]")).toBeNull();
    expect(countInSight(row)).toBeNull();
    expect(row.innerHTML).toContain("group-hover/row:opacity-100");
  });

  it("keeps a one-line name's count beside it, unchanged", async () => {
    boxWidth = 400;
    await draw({ compact: false });
    const row = rowOf("topic");
    expect(row.querySelector("[data-count-at-end]")).toBeNull();
    expect(countInSight(row)?.textContent).toBe("24");
    expect(countInSight(row)?.className).toContain("shrink-0");
  });
});

describe("an open leaf's count (gate U2, sixth reading)", () => {
  const sourceFocus: LeafFocus = { topicId, kind: "source", id: source.id };
  const noteFocus: LeafFocus = { topicId, kind: "note", id: note.id };

  for (const compact of [true, false]) {
    const width = compact ? "960" : "1440";

    it(`an open source leaf shows no count in sight at ${width}, only on hover and focus`, async () => {
      boxWidth = 400;
      await draw({ leaf: sourceFocus, compact });
      const row = rowOf("source");
      expect(row.getAttribute("aria-current")).toBe("true");
      expect(row.querySelector("[data-count-at-end]")).toBeNull();
      expect(countInSight(row)).toBeNull();
      // Still spoken, and still drawn on hover and focus.
      expect(row.textContent).toContain("Notas: 24");
      expect(row.innerHTML).toContain("group-hover/row:opacity-100");
    });

    it(`an open note leaf shows no count at ${width}`, async () => {
      boxWidth = 400;
      await draw({ leaf: noteFocus, compact });
      const row = rowOf("note");
      expect(row.getAttribute("aria-current")).toBe("true");
      expect(countInSight(row)).toBeNull();
    });

    it(`the topic whose window holds the open source keeps its count in sight at ${width}`, async () => {
      boxWidth = 400;
      await draw({ leaf: sourceFocus, compact });
      expect(countInSight(rowOf("topic"))?.textContent).toBe("24");
    });
  }

  it("the topic holding the open source keeps its count at 960 when its name takes the room", async () => {
    boxWidth = 150;
    await draw({ leaf: sourceFocus, compact: true });
    await countLeavesTheFlow(180);
    const topic = rowOf("topic");
    expect(topic.querySelector("[data-count-at-end]")?.textContent).toBe("24");
    expect(rowOf("source").querySelector("[data-count-at-end]")).toBeNull();
  });
});
