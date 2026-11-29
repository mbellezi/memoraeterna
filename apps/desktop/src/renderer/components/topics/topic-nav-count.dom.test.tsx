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
// (§3, §5.3 step 2). Sixth reading: the rule had reached the open source leaf, whose count (its
// notes placed on this topic, 24) read as the source's size beside its page's "85 notas". It is the
// open TOPIC's rule: the open topic row, or the topic whose window holds the open leaf; a leaf keeps
// its count to hover and focus at every width. Seventh reading: every topic row keeps its count
// beside its name on the first line (below).

// Vitest hands CSS to a test as an empty module, so the tokens are read from the disk.
const { readFileSync } = (
  globalThis as unknown as {
    process: {
      getBuiltinModule(id: "node:fs"): { readFileSync(path: URL, encoding: "utf8"): string };
    };
  }
).process.getBuiltinModule("node:fs");

let dom: TestDom;
/** The width every observed box reports. */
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

/** The lines a wrapped name drew: its `block` spans. */
const nameLines = (row: HTMLElement) =>
  [...row.querySelectorAll("[data-wrap-label] span[aria-hidden] > span")].map(
    (line) => line.textContent ?? ""
  );

// Seventh reading (2026-11-20): one rule for every topic row. Its count is beside the name on the
// first line, so the count column is never ragged ("Procedimentos experimentais de / aprendizagem"
// had none, its siblings had theirs, and a count at the end of the last line was the second form
// of the same row); the name wraps before the count, whole on up to three lines.
describe("a topic row at the wide width", () => {
  it("keeps its count in the flow beside the name, whether the name takes one line or more", async () => {
    for (const width of [400, 150]) {
      boxWidth = width;
      await draw({ compact: false });
      const row = rowOf("topic");
      expect(row.querySelector("[data-count-at-end]")).toBeNull();
      expect(countInSight(row)?.textContent).toBe("24");
      expect(countInSight(row)?.className).toContain("shrink-0");
      // On the first line of a row that starts at the top, never absolute at the last one.
      expect(countInSight(row)?.className).not.toContain("absolute");
      expect(row.className).toContain("items-start");
    }
  });

  it("keeps the count even when the name needs the room, and wraps the name instead", async () => {
    boxWidth = 150;
    await draw({ compact: false, name: crowded });
    const row = rowOf("topic");
    expect(countInSight(row)?.textContent).toBe("24");
    expect(row.querySelector("[data-count-at-end]")).toBeNull();
    expect(nameLines(row).length).toBeLessThanOrEqual(3);
  });

  it("takes a third line for a name before keeping only its head and its end", async () => {
    const long = "Procedimentos de aprendizagem e reprodução";
    boxWidth = 112;
    await draw({ compact: false, name: long });
    const lines = nameLines(rowOf("topic"));
    expect(lines.length).toBe(3);
    expect(lines.join(" ")).toBe(long);
    expect(lines.some((line) => line.includes("…"))).toBe(false);
  });

  it("is the open row's rule too, at the compact width", async () => {
    boxWidth = 150;
    await draw({ selected: true, compact: true });
    const row = rowOf("topic");
    expect(row.getAttribute("aria-current")).toBe("true");
    expect(countInSight(row)?.textContent).toBe("24");
    expect(row.querySelector("[data-count-at-end]")).toBeNull();
  });

  it("leaves a closed row's count to hover and focus at the compact width, as before", async () => {
    boxWidth = 150;
    await draw({ compact: true });
    expect(countInSight(rowOf("topic"))).toBeNull();
    expect(rowOf("topic").innerHTML).toContain("group-hover/row:opacity-100");
  });
});

describe("the pointer over a row (owner's trial, 2026-11-29)", () => {
  it("is the hand on a row that a click opens, never the text I-beam", async () => {
    boxWidth = 400;
    await draw({ compact: false });
    const row = rowOf("topic");
    expect(row.getAttribute("class")).toContain("cursor-pointer");
  });
});

describe("the row's fill, which what is drawn over its end takes as its ground", () => {
  it("names tokens that exist, so the actions button and the count never show the name through", async () => {
    boxWidth = 400;
    await draw({ selected: true, compact: false });
    await draw({ compact: false });
    const tokens = readFileSync(new URL("../../tokens.css", import.meta.url), "utf8");
    expect(tokens.length).toBeGreaterThan(1000);
    const classes = [...dom.host.querySelectorAll('[role="treeitem"]')].map(
      (row) => row.getAttribute("class") ?? ""
    );
    const used = new Set(
      classes.flatMap((value) =>
        [...value.matchAll(/\[--row-fill:var\((--[a-z0-9-]+)\)\]/gu)].map((match) => match[1]!)
      )
    );
    // The default, the hover and the selected fills.
    expect(used.size).toBeGreaterThanOrEqual(2);
    for (const name of used) {
      expect(name, "never the Tailwind colour alias").not.toBe("--background");
      expect(tokens, name).toMatch(new RegExp(`^\\s*${name}:\\s*#[0-9a-f]{3,8}`, "mu"));
    }
    // The navigator column's own ground is the canvas: the default fill is exactly that token.
    expect(classes.some((value) => value.includes("[--row-fill:var(--surface-canvas)]"))).toBe(
      true
    );
    // What is drawn over the row's end (a count on demand at the compact width) reads the variable.
    await draw({ compact: true });
    expect(dom.host.innerHTML).toContain("bg-(--row-fill)");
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

  it("the topic holding the open source keeps its count beside its name at 960", async () => {
    boxWidth = 150;
    await draw({ leaf: sourceFocus, compact: true });
    expect(countInSight(rowOf("topic"))?.textContent).toBe("24");
    expect(countInSight(rowOf("source"))).toBeNull();
  });
});
