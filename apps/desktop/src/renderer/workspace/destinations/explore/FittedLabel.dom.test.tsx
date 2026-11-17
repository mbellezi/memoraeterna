// The DOM globals must exist before the components load: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { TopicNavTree } from "../../../components/topics/TopicNavTree";
import { id, nodeSummary, noteLeaf } from "../../../components/topics/topic-fixtures";
import {
  branchDataFromTree,
  emptyBranch,
  rootBranchKey,
  topicRows
} from "../../../components/topics/topic-navigation";
import { labelFitStats } from "./FittedLabel";
import { internSiblings } from "./label-fit";

let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

/** The open object's topic of screen 13 (gate U2, 11-17), read afresh: new rows, the same titles. */
function rows() {
  const topicId = id(10);
  const titles = [
    "Replication and Analysis of Ebbinghaus' Forgetting Curve",
    "Replicação da curva do esquecimento de Ebbinghaus",
    "Replicação da curva clássica do esquecimento de Ebbinghaus"
  ];
  const branches = new Map([
    [
      rootBranchKey,
      emptyBranch(
        "ready",
        branchDataFromTree({
          generation: 1,
          parent: nodeSummary({ id: id(1), title: null, items: 3, children: 1 }),
          nodes: [
            nodeSummary({
              id: topicId,
              title: "Replicação experimental do esquecimento",
              items: 3,
              directItems: 3
            })
          ],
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
          parent: nodeSummary({ id: topicId, title: "Replicação", items: 3, children: 0 }),
          nodes: [],
          items: titles.map((title, n) => noteLeaf(n, { title })),
          moreItems: 0,
          unsorted: 0,
          nextCursor: null
        })
      )
    ]
  ]);
  return topicRows(branches, new Set([topicId]));
}

const tree = (drawn: ReturnType<typeof rows>) => (
  <TopicNavTree
    t={createTranslator("pt-BR")}
    rows={drawn}
    labelledBy="x"
    selectedTopicId={null}
    onToggle={() => undefined}
    onActivate={() => undefined}
  />
);

describe("fitting the leaves of a tree drawn again", () => {
  it("gives equal titles one sibling group, so each row keeps its siblings", () => {
    const first = internSiblings(["a b", "a c"]);
    expect(internSiblings(["a b", "a c"])).toBe(first);
    expect(internSiblings(["a c", "a b"])).not.toBe(first);
  });

  it("fits no label again when the rows are read afresh with the same titles", async () => {
    const before = labelFitStats.fitted;
    await dom.render(tree(rows()));
    const once = labelFitStats.fitted - before;
    // The three leaves were fitted when they were first drawn.
    expect(once).toBeGreaterThanOrEqual(3);
    await dom.render(tree(rows()));
    await dom.render(tree(rows()));
    expect(labelFitStats.fitted - before).toBe(once);
  });
});
