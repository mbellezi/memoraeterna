import type { TopicShapeNode } from "@app/domain";

import { formatView } from "../route";
import type { ScreenModule } from "../surfaces";
import { sample, sampleShape, shapeId } from "../destinations/map/shape/shape-fixtures";
import { ContextColumn, t } from "./context-fixtures";
import { TopicShapeBlock } from "./topic-shape-block";

export const surface = "context-topic-shape";

/** The topic panel's shape block for "Memory and learning": its subtopics, read as a branch. */
const topicId = shapeId(sample.memory);

function branch(): ReturnType<typeof sampleShape> {
  const whole = sampleShape();
  const keep = new Set<string>([topicId]);
  for (const node of whole.nodes)
    if (node.parentId !== null && keep.has(node.parentId)) keep.add(node.id);
  const nodes: TopicShapeNode[] = whole.nodes
    .filter((node) => keep.has(node.id))
    .map((node) => (node.id === topicId ? { ...node, parentId: null, depth: 0 } : node));
  return sampleShape({ nodes, warnings: [], changedToday: [] });
}

export const fixtures: ScreenModule["fixtures"] = {
  success: { "topics.shape": () => branch() },
  empty: {
    "topics.shape": () => {
      const leaf = branch().nodes[0]!;
      return sampleShape({
        nodes: [{ ...leaf, children: 0, directItems: leaf.items }],
        warnings: [],
        changedToday: []
      });
    }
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
      />
    </ContextColumn>
  );
}
