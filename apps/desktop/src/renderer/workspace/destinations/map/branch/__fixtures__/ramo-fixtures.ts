import type {
  ObjectNeighborhood,
  ObjectNeighborhoodNode,
  ObjectNeighborhoodPlace,
  TopicItemLeaf,
  TopicNotes,
  TopicShape,
  TopicShapeNode
} from "@app/domain";

import { nameId, numberedId } from "../../../../../components/viz/__fixtures__/id-fixtures";
import {
  neighbourEdge,
  placeOfPath,
  type NeighbourFixtureKind
} from "../../../../../components/viz/__fixtures__/neighbours-fixtures";

/**
 * `toRamoReads`: a Ramo fixture as the three reads the lens makes (`topics.shape`, `topics.notes`,
 * `objects.neighborhood`) and the topics the fixture shows open. The harness's variants
 * (`scripts/screens/fixtures/ramo.ts`: `ramo-19`, `ramo-40topics`, `ramo-300rows`) come in as
 * structural copies of its `RamoFixture` (the renderer does not import from `scripts/`); the
 * module's own default is the accepted 40-topic frame (`.cache/f6/design/ramo-40/gen-branch.mjs`,
 * `tree()`: "Memória e aprendizagem", 405 notes, 7 topics, 29 subtopics, 4 at the third level, the
 * selected note at depth 5).
 *
 * - The fixture's root is an area (depth 1) under the library's root (depth 0).
 * - A topic's `directItems`: its notes when its children are notes (the listed ones and "+N"), its
 *   "notas diretas" row when it has subtopics, else (a collapsed topic the fixture does not open)
 *   all its notes.
 * - A note row is an item of its topic's first page; a relation on it is a neighbour placed there.
 *   A relation on a collapsed topic with a count k is k neighbours placed on that topic.
 * - Directions follow the dial's fixtures (`neighbourEdge`): the neighbour is the subject except
 *   for "depende de" (the selected note depends on it); suggestions carry the decider's direction.
 */
export type RamoFixtureNodeType = "root" | "topic" | "subtopic" | "note" | "more" | "direct";

export interface RamoFixtureNode {
  id: string;
  type: RamoFixtureNodeType;
  name: string;
  notes: number | null;
  open: boolean;
  onPath: boolean;
  selected: boolean;
  relation: { kind: NeighbourFixtureKind; suggested: boolean; count: number } | null;
  more: number | null;
  where: "topic" | "area" | null;
  children: readonly RamoFixtureNode[];
}

export interface RamoFixtureInput {
  variant: string;
  root: RamoFixtureNode;
  outside: readonly {
    id: string;
    kind: NeighbourFixtureKind;
    title: string;
    path: readonly string[];
  }[];
}

export interface RamoReads {
  shape: TopicShape;
  /** Each topic's own notes, in the fixture's order (`topics.notes`, direct). */
  notes: ReadonlyMap<string, readonly TopicItemLeaf[]>;
  /** The selected note's neighbourhood. */
  neighbourhood: ObjectNeighborhood;
  areaId: string;
  selectedId: string;
  selectedTitle: string;
  /** The topics the fixture draws open. */
  open: readonly string[];
}

export const ramoLibraryRoot = "00000000-0000-4000-8000-00000000e000";

/** Titles of the notes a collapsed topic's connections stand for (they are not drawn as rows). */
const hiddenTitles: Readonly<Record<"pt-BR" | "en", readonly string[]>> = {
  "pt-BR": [
    "Revisões curtas e frequentes rendem mais que uma longa",
    "A curva de retenção achata depois da terceira revisão",
    "Lembrar com esforço fortalece mais que reler",
    "O intervalo ideal cresce com o tempo de retenção desejado",
    "Testes de múltipla escolha também ensinam",
    "O sono depois do estudo protege o que foi aprendido",
    "Sílabas sem sentido isolam a memória do significado",
    "Pares associados medem a força de uma ligação"
  ],
  en: [
    "Short frequent reviews beat one long session",
    "The retention curve flattens after the third review",
    "Effortful recall strengthens more than rereading",
    "The best gap grows with the retention time wanted",
    "Multiple-choice tests also teach",
    "Sleep after study protects what was learned",
    "Nonsense syllables isolate memory from meaning",
    "Paired associates measure the strength of a link"
  ]
};

function shapeNode(
  id: string,
  parentId: string | null,
  depth: number,
  title: string | null,
  items: number,
  directItems: number,
  children: number
): TopicShapeNode {
  return {
    id,
    parentId,
    depth,
    title,
    management: "ai",
    items,
    directItems,
    children,
    health: "good",
    newThisWeek: 0,
    coherence: null
  };
}

const noteLeaf = (id: string, title: string): TopicItemLeaf => ({
  kind: "note",
  id,
  title,
  role: "primary",
  unsorted: false,
  sourceTitle: null,
  provenance: "ai"
});

export function toRamoReads(
  fixture: RamoFixtureInput,
  language: "pt-BR" | "en" = "pt-BR"
): RamoReads {
  const nodes: TopicShapeNode[] = [];
  const notes = new Map<string, TopicItemLeaf[]>();
  const open: string[] = [];
  const neighbours: {
    node: ObjectNeighborhoodNode;
    kind: NeighbourFixtureKind;
    suggested: boolean;
  }[] = [];
  let selected: { id: string; title: string; place: ObjectNeighborhoodPlace } | null = null;
  let hidden = 0;
  const areaId = fixture.root.id;
  const areaTitle = fixture.root.name;

  const placeOf = (ids: readonly string[], titles: readonly string[]): ObjectNeighborhoodPlace => ({
    topicId: ids.at(-1)!,
    topicTitle: titles.at(-1)!,
    areaId,
    areaTitle,
    pathIds: [...ids]
  });
  const neighbour = (
    id: string,
    title: string,
    place: ObjectNeighborhoodPlace,
    relation: NonNullable<RamoFixtureNode["relation"]>
  ) =>
    neighbours.push({
      node: {
        id,
        kind: "note",
        title,
        ideaStatement: `${title}.`,
        language,
        depth: 1,
        place
      },
      kind: relation.kind,
      suggested: relation.suggested
    });

  const walk = (
    node: RamoFixtureNode,
    parentId: string | null,
    depth: number,
    ids: readonly string[],
    titles: readonly string[]
  ) => {
    const topics = node.children.filter((kid) => kid.type === "topic" || kid.type === "subtopic");
    const noteKids = node.children.filter((kid) => kid.type === "note");
    const direct = node.children.find((kid) => kid.type === "direct");
    const ownIds = [...ids, node.id];
    const ownTitles = [...titles, node.name];
    const directItems =
      topics.length > 0 || node.type === "root"
        ? (direct?.notes ?? 0) + noteKids.length
        : (node.notes ?? 0);
    nodes.push(
      shapeNode(node.id, parentId, depth, node.name, node.notes ?? 0, directItems, topics.length)
    );
    if (node.open && node.type !== "root") open.push(node.id);
    const page: TopicItemLeaf[] = [];
    for (const kid of noteKids) {
      page.push(noteLeaf(kid.id, kid.name));
      const place = placeOf(ownIds, ownTitles);
      if (kid.selected) selected = { id: kid.id, title: kid.name, place };
      else if (kid.relation) neighbour(kid.id, kid.name, place, kid.relation);
    }
    if (page.length > 0) notes.set(node.id, page);
    // A collapsed topic's connections: notes placed on it that no row lists.
    if (node.relation && !node.open && node.type !== "root") {
      const titlesOf = hiddenTitles[language];
      for (let index = 0; index < node.relation.count; index += 1) {
        const id = nameId(`ramo-hidden:${node.id}:${index}`);
        neighbour(
          id,
          titlesOf[hidden++ % titlesOf.length]!,
          placeOf(ownIds, ownTitles),
          node.relation
        );
      }
    }
    for (const kid of topics) walk(kid, node.id, depth + 1, ownIds, ownTitles);
  };

  nodes.push(shapeNode(ramoLibraryRoot, null, 0, null, fixture.root.notes ?? 0, 0, 1));
  walk(fixture.root, ramoLibraryRoot, 1, [], []);
  if (selected === null) throw new Error(`${fixture.variant}: no selected note`);
  const focus = selected as { id: string; title: string; place: ObjectNeighborhoodPlace };

  for (const item of fixture.outside)
    neighbours.push({
      node: {
        id: item.id,
        kind: "note",
        title: item.title,
        ideaStatement: `${item.title}.`,
        language,
        depth: 1,
        place: placeOfPath(item.path)
      },
      kind: item.kind,
      suggested: false
    });

  const neighbourhood: ObjectNeighborhood = {
    focus: focus.id,
    depth: 1,
    nodes: [
      {
        id: focus.id,
        kind: "note",
        title: focus.title,
        ideaStatement: `${focus.title}.`,
        language,
        depth: 0,
        place: focus.place
      },
      ...neighbours.map((each) => each.node)
    ],
    edges: neighbours
      .map((each) =>
        neighbourEdge(focus.id, {
          id: each.node.id,
          kind: each.kind,
          title: each.node.title,
          band: "medium",
          path: [],
          suggested: each.suggested,
          directed: true,
          confidencePercent: null,
          keptOn: null,
          quote: null
        })
      )
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    neighbourTotal: neighbours.length,
    truncated: false
  };

  const shape: TopicShape = {
    generation: 1,
    summary: {
      items: fixture.root.notes ?? 0,
      topics: nodes.length - 1,
      meanDepth: 2.4,
      reachable: 1,
      unsortedShare: 0,
      needsVector: 0,
      soft: 0,
      hard: 0
    },
    nodes,
    truncated: false,
    warnings: [],
    changedToday: []
  };
  return {
    shape,
    notes,
    neighbourhood,
    areaId,
    selectedId: focus.id,
    selectedTitle: focus.title,
    open
  };
}

/** The `topics.notes` answer for one topic of a fixture. */
export function ramoNotesPage(reads: RamoReads, input: { id: string; limit?: number }): TopicNotes {
  return { items: (reads.notes.get(input.id) ?? []).slice(0, input.limit ?? 4), nextCursor: null };
}

/** The `objects.neighborhood` answer: the selected note's, or a note alone (no connections). */
export function ramoNeighbourhood(
  reads: RamoReads,
  input: { objectId: string }
): ObjectNeighborhood | null {
  if (input.objectId === reads.selectedId) return reads.neighbourhood;
  const node = reads.neighbourhood.nodes.find((each) => each.id === input.objectId);
  for (const [topicId, page] of reads.notes) {
    const leaf = page.find((item) => item.id === input.objectId);
    if (!leaf && !node) continue;
    const topic = reads.shape.nodes.find((each) => each.id === topicId);
    const place =
      node?.place ??
      (topic
        ? {
            topicId,
            topicTitle: topic.title,
            areaId: reads.areaId,
            areaTitle: reads.shape.nodes.find((each) => each.id === reads.areaId)?.title ?? null,
            pathIds: pathIdsOf(reads, topicId)
          }
        : null);
    const title = leaf?.title ?? node!.title;
    return {
      focus: input.objectId,
      depth: 1,
      nodes: [
        {
          id: input.objectId,
          kind: "note",
          title,
          ideaStatement: `${title}.`,
          language: "pt-BR",
          depth: 0,
          place
        }
      ],
      edges: [],
      neighbourTotal: 0,
      truncated: false
    };
  }
  return null;
}

function pathIdsOf(reads: RamoReads, topicId: string): string[] {
  const byId = new Map(reads.shape.nodes.map((node) => [node.id, node] as const));
  const chain: string[] = [];
  for (
    let at = byId.get(topicId);
    at && at.depth >= 1;
    at = at.parentId ? byId.get(at.parentId) : undefined
  )
    chain.unshift(at.id);
  return chain;
}

// ---------------------------------------------------------------------------------------------
// The accepted 40-topic frame (the module's default data).

type Pair = readonly [string, string];
interface Draft {
  type: RamoFixtureNodeType;
  name?: Pair;
  notes?: number;
  open?: true;
  path?: true;
  selected?: true;
  rel?: { kind: NeighbourFixtureKind; suggested?: true; count?: number };
  more?: number;
  kids?: readonly Draft[];
}

const tp = (
  name: Pair,
  notes: number,
  rest: Omit<Draft, "type" | "name" | "notes"> = {}
): Draft => ({
  type: "topic",
  name,
  notes,
  ...rest
});
const nt = (name: Pair, rest: Omit<Draft, "type" | "name"> = {}): Draft => ({
  type: "note",
  name,
  ...rest
});

const frame40: Draft = {
  type: "root",
  name: ["Memória e aprendizagem", "Memory and learning"],
  notes: 405,
  open: true,
  path: true,
  kids: [
    tp(["Modelos da curva do esquecimento", "Forgetting curve models"], 126, {
      open: true,
      path: true,
      kids: [
        tp(["Medida de savings", "The savings measure"], 41, {
          open: true,
          path: true,
          kids: [
            tp(["Savings em listas de sílabas", "Savings with syllable lists"], 14, {
              open: true,
              path: true,
              kids: [
                nt(
                  [
                    "Ebbinghaus reaprendeu listas de sílabas sem sentido",
                    "Ebbinghaus relearned lists of nonsense syllables"
                  ],
                  { rel: { kind: "dependsOn" } }
                ),
                nt(
                  [
                    "A medida de savings estima quanto a aprendizagem anterior facilita a reaprendizagem",
                    "The savings measure estimates how much earlier learning eases relearning"
                  ],
                  { selected: true }
                ),
                nt(
                  [
                    "Savings superestima a retenção em listas curtas",
                    "Savings overstates retention for short lists"
                  ],
                  { rel: { kind: "contradicts", suggested: true } }
                ),
                nt(
                  [
                    "Listas reaprendidas após 24 horas pouparam um terço das repetições",
                    "Lists relearned after 24 hours saved a third of the repetitions"
                  ],
                  { rel: { kind: "exampleOf" } }
                ),
                { type: "more", more: 10 }
              ]
            }),
            tp(["Savings em textos com sentido", "Savings with meaningful text"], 9, {
              rel: { kind: "extends", count: 2 }
            }),
            tp(["Críticas à medida de savings", "Critiques of the savings measure"], 7),
            tp(["Savings no reaprendizado motor", "Savings in motor relearning"], 5),
            { type: "direct", notes: 6 }
          ]
        }),
        tp(["Ajustes exponenciais e de potência", "Exponential and power-law fits"], 26),
        tp(["Replicações de Ebbinghaus", "Ebbinghaus replications"], 22),
        tp(["Interferência e esquecimento", "Interference and forgetting"], 19),
        tp(["Consolidação e sono", "Consolidation and sleep"], 10),
        { type: "direct", notes: 8 }
      ]
    }),
    tp(["Procedimentos experimentais de memória", "Experimental memory procedures"], 57, {
      open: true,
      kids: [
        tp(["Sílabas sem sentido", "Nonsense syllables"], 13, {
          rel: { kind: "dependsOn", count: 2 }
        }),
        tp(["Intervalos de retenção", "Retention intervals"], 11),
        tp(["Reconhecimento e evocação", "Recognition and recall"], 15),
        tp(["Listas e pares associados", "Lists and paired associates"], 12),
        tp(["Tempo de reação", "Reaction time"], 6)
      ]
    }),
    tp(["Repetição espaçada", "Spaced repetition"], 64, {
      open: true,
      kids: [
        tp(["Algoritmos de agendamento", "Scheduling algorithms"], 18),
        tp(["Efeito de espaçamento", "The spacing effect"], 16),
        tp(["Flashcards e Anki", "Flashcards and Anki"], 21, {
          rel: { kind: "related", count: 3 }
        }),
        tp(["Espaçamento em sala de aula", "Spacing in the classroom"], 9)
      ]
    }),
    tp(["Prática de recuperação", "Retrieval practice"], 48, {
      open: true,
      kids: [
        tp(["Efeito de teste", "The testing effect"], 17, { rel: { kind: "supports", count: 2 } }),
        tp(["Recuperação e transferência", "Retrieval and transfer"], 12),
        tp(["Dificuldades desejáveis", "Desirable difficulties"], 11),
        tp(["Estudo para concursos", "Studying for civil-service exams"], 8, {
          rel: { kind: "exampleOf", count: 2 }
        })
      ]
    }),
    tp(["Memória de trabalho", "Working memory"], 39, {
      open: true,
      kids: [
        tp(["Modelo de Baddeley", "Baddeley's model"], 14),
        tp(["Carga cognitiva", "Cognitive load"], 15),
        tp(["Limites de capacidade", "Capacity limits"], 10)
      ]
    }),
    tp(["Linguagem e memória", "Language and memory"], 40, {
      open: true,
      kids: [
        tp(["Vocabulário em segunda língua", "Second-language vocabulary"], 12),
        tp(["Memória e leitura", "Memory and reading"], 11),
        tp(["Narrativa e lembrança", "Narrative and remembering"], 10),
        tp(["Rimas e cordel na memorização", "Rhyme and cordel in memorizing"], 7)
      ]
    }),
    tp(["Memória autobiográfica", "Autobiographical memory"], 31, {
      open: true,
      kids: [
        tp(["Lembranças da infância", "Childhood memories"], 12),
        tp(["Memorialismo de Pedro Nava", "Pedro Nava's memoirs"], 9),
        tp(["Falsas memórias", "False memories"], 6),
        tp(["Diários e cadernos", "Diaries and notebooks"], 4)
      ]
    })
  ]
};

/** The 40-topic frame's one connection outside the branch. */
const frame40Outside = {
  kind: "related" as const,
  title: [
    "Em “A Cartomante”, Camilo volta a crer no que esquecera",
    "In “A Cartomante”, Camilo comes to believe again what he had forgotten"
  ] as Pair,
  path: [
    ["Literatura brasileira", "Brazilian literature"],
    ["Machado de Assis", "Machado de Assis"]
  ] as readonly Pair[]
};

/** The accepted 40-topic frame as a Ramo fixture, in pt-BR or English. */
export function ramoFrame40(language: "pt-BR" | "en" = "pt-BR"): RamoFixtureInput {
  const pick = (pair: Pair | undefined) => (pair ? (language === "pt-BR" ? pair[0] : pair[1]) : "");
  let counter = 0;
  const make = (draft: Draft): RamoFixtureNode => ({
    id: numberedId(7000 + counter++),
    type: draft.type,
    name: pick(draft.name),
    notes: draft.notes ?? null,
    open: draft.open === true,
    onPath: draft.path === true,
    selected: draft.selected === true,
    relation: draft.rel
      ? {
          kind: draft.rel.kind,
          suggested: draft.rel.suggested === true,
          count: draft.rel.count ?? 1
        }
      : null,
    more: draft.more ?? null,
    where: null,
    children: (draft.kids ?? []).map(make)
  });
  return {
    variant: "ramo-frame40",
    root: make(frame40),
    outside: [
      {
        id: numberedId(7900),
        kind: frame40Outside.kind,
        title: pick(frame40Outside.title),
        path: frame40Outside.path.map(pick)
      }
    ]
  };
}
