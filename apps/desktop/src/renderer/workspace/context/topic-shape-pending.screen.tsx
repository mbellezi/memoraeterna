import type { TopicShapeWarning } from "@app/domain";

import {
  screenAppLanguage,
  screenTopicDiff
} from "../../components/viz/alluvial/__fixtures__/alluvial-screen-fixtures";
import { formatView } from "../route";
import type { ScreenModule } from "../surfaces";
import { sample, sampleShape, shapeId } from "../destinations/map/shape/shape-fixtures";
import { ContextColumn, t } from "./context-fixtures";
import { TopicShapeBlock } from "./topic-shape-block";

/**
 * The topic panel's shape block with a structure change waiting for review (F6 T215, chain link 2):
 * the subtopics, then one line with the change's impact numbers and "Ver na Caixa de entrada".
 * `--variant diff-6|diff-12` reads the harness's proposals; without one, the record's (`diff-6`).
 */
export const surface = "context-topic-pending";

const topicId = shapeId(sample.memory);
const language = () => screenAppLanguage(t.locale);

function shapeWithPending() {
  const diff = screenTopicDiff(language());
  const warning: TopicShapeWarning = {
    topicId,
    code: "pending-review",
    params: { origin: "rebalance", risk: "high", titleKey: "topics.changeSets.proposal" },
    changeSetId: diff.summary.id,
    pendingReview: true
  };
  const whole = sampleShape();
  const keep = new Set<string>([topicId]);
  for (const node of whole.nodes)
    if (node.parentId !== null && keep.has(node.parentId)) keep.add(node.id);
  const nodes = whole.nodes
    .filter((node) => keep.has(node.id))
    .map((node) => (node.id === topicId ? { ...node, parentId: null, depth: 0 } : node));
  return sampleShape({ nodes, warnings: [warning], changedToday: [] });
}

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "topics.shape": () => shapeWithPending(),
    "changes.diff": () => screenTopicDiff(language())
  },
  // No subtopics and nothing waiting: the block's own empty sentence, no pending line.
  empty: {
    "topics.shape": () => {
      const leaf = shapeWithPending().nodes[0]!;
      return sampleShape({
        nodes: [{ ...leaf, children: 0, directItems: leaf.items }],
        warnings: [],
        changedToday: []
      });
    },
    "changes.diff": null
  }
};

const noop = () => undefined;

export function render() {
  return (
    <ContextColumn>
      <TopicShapeBlock
        t={t}
        id={topicId}
        active
        address={`memora://topic/${topicId}`}
        treeAddress={formatView({
          view: "map",
          lens: "shape",
          scope: { kind: "topic", id: topicId }
        })}
        onOpen={noop}
        surface={surface}
        level="area"
        childCount={6}
      />
    </ContextColumn>
  );
}
