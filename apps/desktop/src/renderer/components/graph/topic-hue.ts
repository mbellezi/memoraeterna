import { graphTopicColourCount, graphTopicTokenName } from "./graph-tokens";

/**
 * One topic, one hue, on every screen (T233 round 3, ruling 1). A topic's hue is a property of the
 * topic: its rank among its live siblings (same parent; ordered by title in code-unit order, an
 * unnamed topic as "", then by id) modulo `graphTopicColourCount`. Siblings therefore differ up to
 * six; a topic and its parent may share a hue (they are never drawn as peers). Every lens (Árvore,
 * Ramo, Grafo, dial, Home, Explore, side panel) takes a topic's hue from here and nowhere else.
 */
export interface TopicHueInput {
  id: string;
  parentId: string | null;
  title: string | null;
  /** A retired topic takes no rank and gets no hue. */
  retired?: boolean;
}

const codeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Every live topic's hue index (0..5), by its rank among the live siblings it is given with. */
export function topicHueIndices(
  topics: readonly TopicHueInput[],
  count: number = graphTopicColourCount
): Map<string, number> {
  const byParent = new Map<string | null, TopicHueInput[]>();
  for (const topic of topics) {
    if (topic.retired) continue;
    const siblings = byParent.get(topic.parentId);
    if (siblings) siblings.push(topic);
    else byParent.set(topic.parentId, [topic]);
  }
  const hues = new Map<string, number>();
  for (const siblings of byParent.values()) {
    siblings
      .sort((x, y) => codeUnits(x.title ?? "", y.title ?? "") || codeUnits(x.id, y.id))
      .forEach((topic, rank) => hues.set(topic.id, rank % count));
  }
  return hues;
}

/** One topic's hue index, or null when it is not among `topics` or is retired. */
export function topicHueIndex(topics: readonly TopicHueInput[], id: string): number | null {
  return topicHueIndices(topics).get(id) ?? null;
}

/** One topic's hue token (`--graph-topic-N`), or null when it has none. */
export function topicHueToken(topics: readonly TopicHueInput[], id: string): string | null {
  const index = topicHueIndex(topics, id);
  return index === null ? null : graphTopicTokenName(index);
}
