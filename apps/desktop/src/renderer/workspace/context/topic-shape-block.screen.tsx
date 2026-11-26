import type { TopicShapeNode } from "@app/domain";

import { formatView } from "../route";
import { screenVariant } from "../screen-variant";
import type { ScreenModule } from "../surfaces";
import {
  toArvoreFixture,
  type TreeFixtureInput
} from "../destinations/map/shape/__fixtures__/tree-fixtures";
import { sample, sampleShape, shapeId } from "../destinations/map/shape/shape-fixtures";
import { ContextColumn, t } from "./context-fixtures";
import { TopicShapeBlock } from "./topic-shape-block";

export const surface = "context-topic-shape";

/** The topic panel's shape block for "Memory and learning": its subtopics, read as a branch. */
const topicId = shapeId(sample.memory);

/**
 * With a `topics` variant (`--variant topics-30`) the block reads a branch of the record's tree in
 * the run's language ("Memória e aprendizagem" in pt-BR): the area with the most subtopics.
 */
function variantTopic(): {
  id: string;
  whole: ReturnType<typeof sampleShape>;
  children: number;
} | null {
  const variant = screenVariant<TreeFixtureInput>("topics");
  if (!variant) return null;
  const { shape } = toArvoreFixture(variant.data);
  const areas = shape.nodes.filter((node) => node.depth === 1);
  const area = areas.reduce(
    (best, node) => (node.children > best.children ? node : best),
    areas[0]!
  );
  return { id: area.id, whole: shape, children: area.children };
}

function branch(): ReturnType<typeof sampleShape> {
  const variant = variantTopic();
  const whole = variant?.whole ?? sampleShape();
  const rootId = variant?.id ?? topicId;
  const keep = new Set<string>([rootId]);
  for (const node of whole.nodes)
    if (node.parentId !== null && keep.has(node.parentId)) keep.add(node.id);
  const nodes: TopicShapeNode[] = whole.nodes
    .filter((node) => keep.has(node.id))
    .map((node) => (node.id === rootId ? { ...node, parentId: null, depth: 0 } : node));
  return sampleShape({ nodes, warnings: [], changedToday: [] });
}

export const fixtures: ScreenModule["fixtures"] = {
  success: { "topics.shape": () => branch() },
  empty: {
    "topics.shape": () => {
      const leaf = branch().nodes[0]!;
      return sampleShape({
        nodes: [{ ...leaf, children: 0, directItems: leaf.items, directNotes: leaf.notes }],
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
        level="area"
        childCount={variantTopic()?.children ?? 6}
      />
    </ContextColumn>
  );
}
