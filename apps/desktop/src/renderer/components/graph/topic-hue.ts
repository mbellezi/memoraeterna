import { graphTopicColourCount, graphTopicTokenName } from "./graph-tokens";
import { topicHueStore } from "./topic-hue-store";

/**
 * One topic, one hue, on every screen (T233 round 3, finding 1). A topic's hue is a property of the
 * topic, read once for the whole tree by the main process (`topics.hues`: its rank among its live
 * siblings by creation, modulo six) and held by `topic-hue-store`. Every lens (Árvore, Ramo, Grafo,
 * dial, Home, Explore, side panel, navigator) asks here by topic id, so no lens ranks the rows it
 * happens to hold. Only while the store is empty (first paint, or a fixture without the read) do
 * these answer with the old local rank (by title among the siblings given).
 */
export interface TopicHueInput {
  id: string;
  parentId: string | null;
  title: string | null;
  /** A retired topic gets no hue (the app-wide source keeps its place in the rank; this local fallback, used only before the source answers, skips it). */
  retired?: boolean;
}

const codeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The fallback: rank among the live siblings given, by title then id. */
function localRank(topics: readonly TopicHueInput[], count: number): Map<string, number> {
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

/**
 * Every given live topic's hue index (0..5): from the one hue map when it has been read, else the
 * local rank. `map` overrides the store (tests, a model built for one fixed map).
 */
export function topicHueIndices(
  topics: readonly TopicHueInput[],
  count: number = graphTopicColourCount,
  map: ReadonlyMap<string, number> = topicHueStore().map()
): Map<string, number> {
  const local = localRank(topics, count);
  if (map.size === 0) return local;
  // A topic the map does not hold yet (created since the last read, or a fixture's own) keeps its
  // local rank until the read after `tree.changed` answers.
  const hues = new Map<string, number>();
  for (const [id, rank] of local) hues.set(id, (map.get(id) ?? rank) % count);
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

/** One topic's hue index by id alone, from the hue map; null before it is read or for no topic. */
export function topicHueIndexById(
  id: string,
  map: ReadonlyMap<string, number> = topicHueStore().map()
): number | null {
  return map.get(id) ?? null;
}

/** One topic's hue token by id alone (new call sites); null before the map is read. */
export function topicHueTokenById(
  id: string,
  map: ReadonlyMap<string, number> = topicHueStore().map()
): string | null {
  const index = topicHueIndexById(id, map);
  return index === null ? null : graphTopicTokenName(index);
}
