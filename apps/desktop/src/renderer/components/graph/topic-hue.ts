import { graphTopicColourCount, graphTopicTokenName } from "./graph-tokens";
import { topicHueStore } from "./topic-hue-store";

/**
 * One topic, one hue, on every screen (T233 round 3, finding 1). A topic's hue is a property of the
 * topic, read once for the whole tree by the main process (`topics.hues`) and held by
 * `topic-hue-store`. Every lens (Árvore, Ramo, Grafo, dial, Home, Explore, side panel, navigator)
 * asks here by topic id, so no lens ranks the rows it happens to hold. The rule (round 4: a child
 * never takes its parent's hue): a first-level topic takes `rank % 6`, a deeper one
 * `(parent's hue + 1 + rank % 5) % 6`, `rank` being its place among its siblings by creation. Only
 * while the store is empty (first paint, or a fixture without the read) do these answer with the
 * same rule over a local rank (by title among the siblings given).
 */
export interface TopicHueInput {
  id: string;
  parentId: string | null;
  title: string | null;
  /** A retired topic gets no hue (the app-wide source keeps its place in the rank; this local fallback, used only before the source answers, skips it). */
  retired?: boolean;
  /** 0 marks the tree's root when it is given (the Árvore's nodes): its children are first-level. */
  depth?: number;
}

const codeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The rule of `topics.hues` (`topicHueOf` in the db package): `parentHue` null for a first-level topic. */
export function topicHueFromParent(
  parentHue: number | null,
  rank: number,
  count: number = graphTopicColourCount
): number {
  if (count <= 1) return 0;
  return parentHue === null ? rank % count : (parentHue + 1 + (rank % (count - 1))) % count;
}

/**
 * Every given live topic's hue index (0..5): from the one hue map when it holds the topic, else the
 * same rule over the local rank (among the live siblings given, by title then id). A topic whose
 * parent is not given, or whose parent is the given root (`depth` 0, no parent), is first-level; a
 * topic the map does not hold yet (created since the last read, or a fixture's own) takes the rule
 * from its parent's hue until the read after `tree.changed` answers. `map` overrides the store
 * (tests, a model built for one fixed map).
 */
export function topicHueIndices(
  topics: readonly TopicHueInput[],
  count: number = graphTopicColourCount,
  map: ReadonlyMap<string, number> = topicHueStore().map()
): Map<string, number> {
  const live = topics.filter((topic) => !topic.retired);
  const byId = new Map(live.map((topic) => [topic.id, topic] as const));
  const byParent = new Map<string | null, TopicHueInput[]>();
  for (const topic of live) {
    const siblings = byParent.get(topic.parentId);
    if (siblings) siblings.push(topic);
    else byParent.set(topic.parentId, [topic]);
  }
  const ranks = new Map<string, number>();
  for (const siblings of byParent.values())
    siblings
      .sort((x, y) => codeUnits(x.title ?? "", y.title ?? "") || codeUnits(x.id, y.id))
      .forEach((topic, rank) => ranks.set(topic.id, rank));
  const hues = new Map<string, number>();
  const visiting = new Set<string>();
  const hueOf = (topic: TopicHueInput): number => {
    const known = hues.get(topic.id);
    if (known !== undefined) return known;
    const held = map.get(topic.id);
    let hue: number;
    if (held !== undefined) hue = held % count;
    else {
      const parent = topic.parentId === null ? undefined : byId.get(topic.parentId);
      const firstLevel =
        !parent || visiting.has(parent.id) || (parent.parentId === null && parent.depth === 0);
      visiting.add(topic.id);
      hue = topicHueFromParent(
        firstLevel || !parent ? null : hueOf(parent),
        ranks.get(topic.id) ?? 0,
        count
      );
      visiting.delete(topic.id);
    }
    hues.set(topic.id, hue);
    return hue;
  };
  for (const topic of live) hueOf(topic);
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
