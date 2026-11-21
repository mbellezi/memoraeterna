import type {
  ObjectNeighborhood,
  ObjectNeighborhoodEdge,
  ObjectNeighborhoodNode,
  ObjectNeighborhoodPlace,
  RelationConfidenceWord
} from "@app/domain";

/**
 * Synthetic `objects.neighborhood` answers for the dial (T212), the branch lens (T216) and their
 * screens: no real library content, deterministic (two builds are equal), every value inside the
 * contract (`ObjectNeighborhoodSchema`, checked by `viz-fixtures.test.ts`). T201 owns the named
 * density variants built on `neighbourhoodFixture`.
 */
export const vizId = (n: number): string =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

/** The tree the places hang from: three areas, topics below them, one topic with no name yet. */
export const vizTopics = {
  memory: { id: vizId(9001), title: "Memória e aprendizagem" },
  forgetting: { id: vizId(9002), title: "Curva do esquecimento" },
  spacing: { id: vizId(9003), title: "Repetição espaçada" },
  language: { id: vizId(9011), title: "Linguagem" },
  vocabulary: { id: vizId(9012), title: "Vocabulário" },
  methods: { id: vizId(9021), title: "Métodos de pesquisa" },
  unnamed: { id: vizId(9022), title: null }
} as const;

const area = (key: keyof typeof vizTopics) => vizTopics[key];

/** The primary places a fixture hands out, in rotation; the selected branch is Memória > Esquecimento. */
export const vizPlaces: ObjectNeighborhoodPlace[] = [
  placeOf(["memory", "forgetting"]),
  placeOf(["memory", "spacing"]),
  placeOf(["memory"]),
  placeOf(["language", "vocabulary"]),
  placeOf(["methods", "unnamed"]),
  placeOf(["methods"])
];

function placeOf(path: Array<keyof typeof vizTopics>): ObjectNeighborhoodPlace {
  const first = area(path[0]!);
  const last = area(path.at(-1)!);
  return {
    topicId: last.id,
    topicTitle: last.title,
    areaId: first.id,
    areaTitle: first.title,
    pathIds: path.map((key) => area(key).id)
  };
}

const titles = [
  "A curva do esquecimento cai depressa nas primeiras horas",
  "Revisões espaçadas fixam a memória por mais tempo",
  "Replicação de Murre e Dros confirma a curva de 1885",
  "O sono consolida o que foi aprendido no dia",
  "Recordar é mais eficaz do que reler",
  "Intervalos crescentes reduzem o esforço total",
  "A interferência explica parte do esquecimento",
  "Vocabulário novo precisa de contexto para ficar",
  "Cartões de memória funcionam melhor com perguntas curtas",
  "O efeito de espaçamento aparece em adultos e crianças",
  "Dormir pouco prejudica a retenção do dia seguinte",
  "A atenção dividida atrapalha a codificação"
] as const;

/** The relation kinds a fixture rotates through: the directed ones and the symmetric ones. */
export const vizRelationTypes = [
  "supports",
  "contradicts",
  "extends",
  "depends_on",
  "example_of",
  "similar_to",
  "supports"
] as const;

const confidences: RelationConfidenceWord[] = [
  "high",
  "medium",
  "low",
  "unknown",
  "high",
  "medium",
  "high"
];

export interface NeighbourhoodFixtureOptions {
  /** Neighbours drawn (the focus not counted), 0 to 40. */
  neighbours: number;
  /** Depth of the answer; the neighbours past the first twelve hang from them at depth 2. */
  depth?: 1 | 2;
  /** Related notes the focus has in all; more than `neighbours` marks the answer `truncated`. */
  total?: number;
  /** Notes without a primary place: every n-th neighbour (default 7; 0 for none). */
  unplacedEvery?: number;
  /** Relations among the neighbours themselves (default one per five neighbours). */
  among?: number;
}

/**
 * The focus and `neighbours` related notes: kinds, confidence words, states and directions rotate
 * on fixed patterns so every kind, band, state, a legacy row (state `applied`, no band, confidence
 * `unknown`) and an unplaced note appear as soon as there are a dozen neighbours. The focus stands
 * in Memória e aprendizagem › Curva do esquecimento.
 */
export function neighbourhoodFixture(options: NeighbourhoodFixtureOptions): ObjectNeighborhood {
  const count = Math.max(0, Math.min(40, options.neighbours));
  const depth = options.depth ?? 1;
  const unplacedEvery = options.unplacedEvery ?? 7;
  const focus: ObjectNeighborhoodNode = {
    id: vizId(1),
    kind: "note",
    title: "Replicações online reproduzem a economia de 1885",
    ideaStatement: "A economia de 1885 se reproduz em amostras online.",
    language: "pt-BR",
    depth: 0,
    place: vizPlaces[0]!
  };
  const nodes: ObjectNeighborhoodNode[] = [focus];
  for (let index = 0; index < count; index += 1) {
    const title = `${titles[index % titles.length]!}${index >= titles.length ? ` (${Math.floor(index / titles.length) + 1})` : ""}`;
    nodes.push({
      id: vizId(100 + index),
      kind: "note",
      title,
      ideaStatement: `${title}.`,
      language: index % 5 === 4 ? null : "pt-BR",
      depth: depth === 2 && index >= 12 ? 2 : 1,
      place:
        unplacedEvery > 0 && index % unplacedEvery === unplacedEvery - 1
          ? null
          : vizPlaces[index % vizPlaces.length]!
    });
  }
  const edge = (n: number, from: string, to: string, index: number): ObjectNeighborhoodEdge => {
    const [lo, hi] = from < to ? [from, to] : [to, from];
    const type = vizRelationTypes[index % vizRelationTypes.length]!;
    const symmetric = type === "similar_to" || type === "contradicts";
    const legacy = index % 11 === 10;
    const confidence = legacy ? "unknown" : confidences[index % confidences.length]!;
    const kept = !legacy && confidence === "high" && index % 2 === 0;
    const directed = !symmetric && !legacy && index % 3 !== 2;
    return {
      id: vizId(1000 + n),
      lo,
      hi,
      direction: legacy
        ? "unknown"
        : symmetric
          ? "symmetric"
          : directed
            ? // The focus has the lowest id, so lo_to_hi reads "esta nota <verbo>" and hi_to_lo "<verbo> esta nota".
              index % 2 === 0
              ? "lo_to_hi"
              : "hi_to_lo"
            : "unknown",
      type: legacy ? "similar_to" : type,
      state: legacy ? "applied" : kept ? "kept" : confidence === "high" ? "applied" : "suggested",
      band: legacy ? null : confidence === "high" ? "apply" : "suggest",
      confidence
    };
  };
  const edges: ObjectNeighborhoodEdge[] = [];
  nodes
    .filter((entry) => entry.depth === 1)
    .forEach((entry, index) => edges.push(edge(index, focus.id, entry.id, index)));
  const first = nodes.filter((entry) => entry.depth === 1);
  const second = nodes.filter((entry) => entry.depth === 2);
  second.forEach((entry, index) => {
    const seed = first[index % first.length]!;
    edges.push(edge(500 + index, seed.id, entry.id, 3 + index));
  });
  const among = options.among ?? Math.floor(first.length / 5);
  for (let index = 0; index < among && first.length > 2; index += 1) {
    const left = first[(index * 3) % first.length]!;
    const right = first[(index * 3 + 2) % first.length]!;
    if (left.id !== right.id) edges.push(edge(800 + index, left.id, right.id, 7 + index));
  }
  const total = options.total ?? first.length;
  return {
    focus: focus.id,
    depth,
    nodes,
    edges: edges.sort((a, b) => (a.id < b.id ? -1 : 1)),
    neighbourTotal: total,
    truncated: total > first.length
  };
}

/** The 11-connection answer the design's round-4 record draws at full size (a disc and a spoke each). */
export const neighbourhood11 = (): ObjectNeighborhood => neighbourhoodFixture({ neighbours: 11 });

/** 40 neighbours: dots with no spokes, every name on the list twin. */
export const neighbourhood40 = (): ObjectNeighborhood => neighbourhoodFixture({ neighbours: 40 });

/** The focus has 57 related notes and the answer holds the 40 strongest ("As 40 conexões mais fortes de 57"). */
export const neighbourhood57 = (): ObjectNeighborhood =>
  neighbourhoodFixture({ neighbours: 40, total: 57 });

/** A note with no shown relation: the dial's empty state. */
export const neighbourhoodAlone = (): ObjectNeighborhood =>
  neighbourhoodFixture({ neighbours: 0, among: 0 });

/** Depth 2: the second ring hangs from the first twelve. */
export const neighbourhoodDepth2 = (): ObjectNeighborhood =>
  neighbourhoodFixture({ neighbours: 24, depth: 2, total: 14 });
