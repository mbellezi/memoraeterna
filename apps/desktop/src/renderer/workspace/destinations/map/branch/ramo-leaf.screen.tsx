import type {
  ObjectNeighborhood,
  ObjectNeighborhoodPlace,
  TopicItemLeaf,
  TopicShape
} from "@app/domain";

import {
  neighbourEdge,
  type NeighbourFixtureKind
} from "../../../../components/viz/__fixtures__/neighbours-fixtures";

import { screenLocale, screenTranslator } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import { shapeId, shapeNode } from "../shape/shape-fixtures";
import { RamoLens } from "./RamoLens";
import { ramoLeafListed } from "./ramo-model";

/**
 * Map › Ramo on a leaf topic of a flat tree, before a note is picked (T233 V2 round 2: the live flat
 * base's first view listed 2 of 17 notes, then "+15 notas", under an empty "Conexões" head). The
 * branch is one topic's notes: it lists a card's worth of them before its "+N notas" row; the empty
 * connections column's place says the next action ("Conexões: escolha uma nota", round 3), the key
 * draws no mark the branch does not use, and the readout offers the first notes as buttons.
 */
export const surface = "map-ramo-leaf";

const t = screenTranslator();
const noop = () => undefined;

const leafId = shapeId(201);
const pt = [
  "Intervalos de retenção do experimento",
  "O intervalo de retenção não alterou significativamente as repetições iniciais",
  "Listas reaprendidas após um dia pouparam um terço das repetições",
  "A curva cai depressa na primeira hora",
  "Sílabas sem sentido como material neutro",
  "O método da economia mede a reaprendizagem",
  "Repetições espaçadas rendem mais que repetições seguidas",
  "A ordem das listas foi sorteada a cada sessão",
  "O efeito da hora do dia nas sessões",
  "Sessões interrompidas foram descartadas",
  "A reaprendizagem após trinta e um dias",
  "Comparação com a curva de Ebbinghaus",
  "Pausas entre listas de treze sílabas",
  "O cansaço ao fim de cada sessão",
  "Registro das repetições a cada lista",
  "A medida de savings em porcentagem",
  "Limites de um único participante"
];
const en = [
  "Retention intervals of the experiment",
  "The retention interval did not significantly change the first repetitions",
  "Lists relearned after a day saved a third of the repetitions",
  "The curve falls fast in the first hour",
  "Nonsense syllables as neutral material",
  "The savings method measures relearning",
  "Spaced repetitions yield more than massed ones",
  "The order of the lists was drawn at each session",
  "The effect of the time of day on the sessions",
  "Interrupted sessions were discarded",
  "Relearning after thirty-one days",
  "Comparison with Ebbinghaus's curve",
  "Pauses between lists of thirteen syllables",
  "Fatigue at the end of each session",
  "Record of the repetitions for each list",
  "The savings measure as a percentage",
  "Limits of a single participant"
];

function titles(): readonly string[] {
  return screenLocale() === "pt-BR" ? pt : en;
}

function shape(): TopicShape {
  const notes = titles().length;
  const others: ReadonlyArray<readonly [string, number]> = [
    ["Replicação experimental do esquecimento", 24],
    ["Desenho experimental da retenção", 14]
  ];
  const items = notes + others.reduce((sum, [, count]) => sum + count, 0);
  return {
    generation: 1,
    summary: {
      items,
      notes: items,
      topics: others.length + 1,
      meanDepth: 1,
      reachable: 1,
      unsortedShare: 0,
      needsVector: 0,
      soft: 0,
      hard: 0
    },
    nodes: [
      shapeNode(200, null, 0, null, items, { directItems: 0, children: others.length + 1 }),
      shapeNode(
        201,
        200,
        1,
        screenLocale() === "pt-BR" ? "Aprendizagem e retenção" : "Learning and retention",
        notes
      ),
      ...others.map(([title, count], index) => shapeNode(202 + index, 200, 1, title, count))
    ],
    truncated: false,
    warnings: [],
    changedToday: []
  };
}

const leaf = (title: string, index: number): TopicItemLeaf => ({
  kind: "note",
  id: shapeId(300 + index),
  title,
  role: "primary",
  unsorted: false,
  sourceTitle: null,
  provenance: "ai"
});

/**
 * A picked note's neighbourhood as the live flat base showed it (T233 round 3b item 1): seven
 * suggestions to notes of the leaf (four extensions, two supports, one example) and two outside
 * it, so `--interact` can pick a note and draw its rails.
 */
function neighbourhood(input: { objectId: string }): ObjectNeighborhood | null {
  const index = titles().findIndex((_, at) => shapeId(300 + at) === input.objectId);
  if (index < 0) return null;
  const leafTitle = shape().nodes[1]!.title;
  const here = {
    topicId: leafId,
    topicTitle: leafTitle,
    areaId: leafId,
    areaTitle: leafTitle,
    pathIds: [leafId]
  };
  const away = (topic: number) => {
    const node = shape().nodes.find((each) => each.id === shapeId(topic))!;
    return {
      topicId: node.id,
      topicTitle: node.title,
      areaId: node.id,
      areaTitle: node.title,
      pathIds: [node.id]
    };
  };
  const plan: ReadonlyArray<readonly [number, NeighbourFixtureKind, boolean]> = [
    [0, "extends", true],
    [1, "extends", true],
    [2, "extends", true],
    [5, "supports", true],
    [8, "extends", true],
    [10, "supports", true],
    [12, "exampleOf", true]
  ];
  const node = (id: string, title: string, place: ObjectNeighborhoodPlace) => ({
    id,
    kind: "note" as const,
    title,
    ideaStatement: `${title}.`,
    language: screenLocale() === "pt-BR" ? "pt-BR" : "en",
    depth: (id === input.objectId ? 0 : 1) as 0 | 1,
    place
  });
  const inside = plan
    .filter(([at]) => at !== index)
    .map(([at, rel, suggested]) => ({
      node: node(shapeId(300 + at), titles()[at]!, here),
      rel,
      suggested
    }));
  const outside = [
    {
      node: node(shapeId(400), "Replicação da curva clássica", away(202)),
      rel: "related" as const
    },
    {
      node: node(shapeId(401), "Desenho de listas equivalentes", away(203)),
      rel: "supports" as const
    }
  ].map((each) => ({ ...each, suggested: true }));
  const neighbours = [...inside, ...outside];
  return {
    focus: input.objectId,
    depth: 1,
    nodes: [node(input.objectId, titles()[index]!, here), ...neighbours.map((each) => each.node)],
    edges: neighbours.map((each) =>
      neighbourEdge(input.objectId, {
        id: each.node.id,
        kind: each.rel,
        title: each.node.title,
        band: "medium",
        path: [],
        suggested: each.suggested,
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
      items:
        input.id === leafId
          ? titles()
              .map(leaf)
              .slice(0, input.limit ?? ramoLeafListed)
          : [],
      nextCursor: null
    })
  },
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
        scope={{ kind: "topic", id: leafId }}
        onOpenNote={noop}
        onOpenTopic={noop}
        onCenter={noop}
        onShowTree={noop}
        frame={{ surface }}
      />
    </div>
  );
}
