// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { id, nodeSummary } from "./topic-fixtures";
import { branchDataFromTree, emptyBranch, rootBranchKey, topicRows } from "./topic-navigation";
import { TopicNavTree } from "./TopicNavTree";

// Gate U2, fifth reading: at 960 the open topic's row hid its count ("Replicação experimental / do
// esquecimento" took the count's room), though the design record keeps the count on the open row
// (§3, §5.3 step 2). It now sits at the end of the name's last line, where that line has room.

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

function rows() {
  const node = nodeSummary({ id: id(11), title, items: 24, children: 0, directItems: 0 });
  return topicRows(
    new Map([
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
      ]
    ]),
    new Set()
  );
}

async function draw(selected: boolean) {
  await dom.render(
    <TopicNavTree
      t={createTranslator("pt-BR")}
      rows={rows()}
      labelledBy="x"
      selectedTopicId={selected ? id(11) : null}
      quietCounts={false}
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

describe("the open row at the compact width", () => {
  it("keeps its count, at the end of the name's last line, when the name takes the count's room", async () => {
    // Beside its count the name needs three lines; without it, two: "…experimental / do esquecimento".
    boxWidth = 150;
    await draw(true);
    await countLeavesTheFlow(180);
    const count = dom.host.querySelector("[data-count-at-end]");
    expect(count?.textContent).toBe("24");
    expect(count?.className).toContain("bottom-1");
    expect(count?.className).not.toContain("opacity-0");
  });

  it("leaves another row's dropped count to hover and focus", async () => {
    boxWidth = 150;
    await draw(false);
    await countLeavesTheFlow(180);
    expect(dom.host.querySelector("[data-count-at-end]")).toBeNull();
  });
});
