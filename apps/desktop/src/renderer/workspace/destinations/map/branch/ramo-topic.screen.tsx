import type { ObjectNeighborhood, ObjectNeighborhoodPlace } from "@app/domain";

import {
  neighbourEdge,
  type NeighbourFixtureKind
} from "../../../../components/viz/__fixtures__/neighbours-fixtures";

import { screenLocale, screenTranslator } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import { shapeId } from "../shape/shape-fixtures";
import { ramoTopicAreaId, ramoTopicPage, ramoTopicShape } from "./__fixtures__/ramo-topic-fixtures";
import { RamoLens } from "./RamoLens";
import { ramoFillPage } from "./ramo-model";

/**
 * Map › Ramo opened on a topic whose subtopics are leaves, before a note is picked (T233 V2 round 3,
 * the live deep base's first view: "Curva do esquecimento", four closed subtopics, read as a bare
 * list). The largest subtopic opens by itself so notes are there to pick, the crumb says "você está
 * aqui", the connections column's place says the next action, and the readout offers the first
 * notes as buttons. The smallest subtopic's page carries a note placed there as a SECONDARY place
 * (its home is the largest topic): it is never listed twice, and "+N" counts current notes primarily
 * placed (`directNotes`), the headline's set.
 */
export const surface = "map-ramo-topic";

const t = screenTranslator();
const noop = () => undefined;
const language = () => (screenLocale() === "pt-BR" ? "pt-BR" : "en");
const shape = () => ramoTopicShape(language());

/** Where a note of subtopic `index` (0 to 3) lives: the area, then its subtopic. */
const placeOf = (index: number): ObjectNeighborhoodPlace => {
  const nodes = shape().nodes;
  const topic = nodes.find((node) => node.id === shapeId(401 + index))!;
  return {
    topicId: topic.id,
    topicTitle: topic.title,
    areaId: ramoTopicAreaId,
    areaTitle: nodes.find((node) => node.id === ramoTopicAreaId)!.title,
    pathIds: [ramoTopicAreaId, topic.id]
  };
};

/**
 * A picked note's neighbourhood as the live deep base showed it (T233 round 4 item 5): with a note
 * of the largest subtopic picked, six examples and two extensions in its own subtopic, two supports
 * in the next one, one relation in a collapsed one, all suggested, and three notes outside the
 * branch, so `--interact` can pick a note there (without it a pick showed the error state).
 */
function neighbourhood(input: { objectId: string }): ObjectNeighborhood | null {
  // The four subtopics' notes: `ramoTopicPage`'s ids (500 + subtopic × 100 + i).
  const pages = [0, 1, 2, 3].map((index) =>
    ramoTopicPage(language(), shapeId(401 + index), ramoFillPage)
  );
  const at = pages.findIndex((page) => page.some((leaf) => leaf.id === input.objectId));
  if (at < 0) return null;
  const self = pages[at]!.find((leaf) => leaf.id === input.objectId)!;
  const plan: ReadonlyArray<readonly [number, number, NeighbourFixtureKind]> = [
    [0, 0, "exampleOf"],
    [0, 1, "exampleOf"],
    [0, 2, "exampleOf"],
    [0, 3, "exampleOf"],
    [0, 4, "exampleOf"],
    [0, 5, "exampleOf"],
    [0, 6, "extends"],
    [0, 7, "related"],
    [0, 9, "extends"],
    [1, 0, "supports"],
    [1, 1, "supports"],
    [2, 0, "related"]
  ];
  const node = (id: string, title: string, place: ObjectNeighborhoodPlace) => ({
    id,
    kind: "note" as const,
    title,
    ideaStatement: `${title}.`,
    language: language(),
    depth: (id === input.objectId ? 0 : 1) as 0 | 1,
    place
  });
  const inside = plan
    .map(([topic, i, rel]) => ({ leaf: pages[topic]![i]!, topic, rel }))
    .filter(({ leaf }) => leaf.id !== input.objectId)
    .map(({ leaf, topic, rel }) => ({ node: node(leaf.id, leaf.title, placeOf(topic)), rel }));
  // Outside the drawn branch: places under another area of the library.
  const away = (n: number, title: string): ObjectNeighborhoodPlace => ({
    topicId: shapeId(900 + n),
    topicTitle: title,
    areaId: shapeId(900 + n),
    areaTitle: title,
    pathIds: [shapeId(900 + n)]
  });
  const outsideWords =
    language() === "pt-BR"
      ? ["Memória de trabalho", "Sono e consolidação", "Revisão espaçada"]
      : ["Working memory", "Sleep and consolidation", "Spaced review"];
  const outside = outsideWords.map((title, n) => ({
    node: node(shapeId(910 + n), `${title}: ${n + 1}`, away(n, title)),
    rel: "related" as const
  }));
  const neighbours = [...inside, ...outside];
  return {
    focus: input.objectId,
    depth: 1,
    nodes: [node(self.id, self.title, placeOf(at)), ...neighbours.map((each) => each.node)],
    edges: neighbours.map((each) =>
      neighbourEdge(input.objectId, {
        id: each.node.id,
        kind: each.rel,
        title: each.node.title,
        band: "medium",
        path: [],
        suggested: true,
        directed: true,
        confidencePercent: null,
        keptOn: null,
        quote: null
      })
    ),
    neighbourTotal: neighbours.length,
    truncated: false
  };
}

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "objects.neighborhood": neighbourhood,
    "topics.shape": () => shape(),
    "topics.notes": (input: { id: string; limit?: number }) => ({
      items: ramoTopicPage(language(), input.id, input.limit ?? ramoFillPage),
      nextCursor: null
    })
  },
  // A tree with no areas: the topic is not there (the empty state).
  empty: {
    "topics.shape": () => {
      const whole = shape();
      return {
        ...whole,
        nodes: whole.nodes.filter((node) => node.depth === 0),
        summary: { ...whole.summary, items: 0, notes: 0, topics: 0 }
      };
    },
    "topics.notes": () => ({ items: [], nextCursor: null })
  }
};

export function render() {
  return (
    // The Map page's box: as tall as the window, the lens bounded inside it (round 3b).
    <div className="flex h-full min-h-0 flex-col bg-background px-6 py-5 max-[1179px]:px-4">
      <RamoLens
        t={t}
        active
        scope={{ kind: "topic", id: ramoTopicAreaId }}
        onOpenNote={noop}
        onOpenTopic={noop}
        onCenter={noop}
        onShowTree={noop}
        frame={{ surface }}
      />
    </div>
  );
}
