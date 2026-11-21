/**
 * The relations dial's fixtures: one note and its neighbours. The 11- and the 40-neighbour sets
 * reproduce the datasets of the design record's `docs/design/f6-mockups/gen-relations.mjs` (`N11`,
 * `N40` and `CENTER`: same titles, kinds, bands, suggestions and counts), so a contact sheet puts a
 * capture beside the record's `mock-relations.*.png`. The 5- and 24-neighbour sets and the 304 px
 * panel's 8 and 20 are fixed selections of those two (the first of each kind, or a listed index), so
 * a smaller set is always a subset of a bigger one and nothing in them is new text.
 *
 * Names: `neighbours-5|11|24|40` (the Map's dial and the Note page) and `panel-8|20` (the context
 * panel's 304 px dial).
 */
import { fixtureId, text, type FixtureLanguage, type Random, type Text } from "./lang";

export const relationKinds = [
  "supports",
  "extends",
  "exampleOf",
  "dependsOn",
  "related",
  "contradicts"
] as const;
export type RelationKind = (typeof relationKinds)[number];
/** How often a library's relations are of each kind: supports most, contradicts least. */
const kindWeights: readonly number[] = [6, 3, 2, 2, 4, 1];

export function drawKind(random: Random): RelationKind {
  return relationKinds[random.weighted(kindWeights)] ?? "related";
}

export type ConfidenceBand = "high" | "medium" | "low";

export interface NeighbourFixture {
  id: string;
  kind: RelationKind;
  title: string;
  band: ConfidenceBand | "unknown";
  /** Area, topic, subtopic. */
  path: string[];
  /** A connection the Gardener proposed and the person has not decided. */
  suggested: boolean;
  /** A suggestion whose direction the decider gave (production keeps it); absent: none given. */
  directed?: true;
  /** The confidence as a percentage, where the record gives one. */
  confidencePercent: number | null;
  /** The day the person kept the connection (ISO date), or null. */
  keptOn: string | null;
  quote: string | null;
}

export interface NeighboursFixture {
  /** The variant name: `neighbours-11`, `panel-8`. */
  variant: string;
  /** Where the dial is drawn: the Map's sheet or the 304 px context panel. */
  layout: "map" | "panel";
  center: { id: string; title: string; path: string[] };
  neighbours: NeighbourFixture[];
  /** What the note has in all; equal to `neighbours.length` here (no truncation in these sets). */
  total: number;
}

const names = {
  mem: ["Memória e aprendizagem", "Memory and learning"],
  mod: ["Modelos da curva do esquecimento", "Forgetting-curve models"],
  proc: ["Procedimentos experimentais de memória", "Memory experimental procedures"],
  savings: ["Medida de savings", "Savings measure"],
  repl: ["Replicações de Ebbinghaus", "Ebbinghaus replications"],
  fits: ["Ajustes exponenciais e de potência", "Exponential and power fits"],
  lang: ["Linguagem e memória", "Language and memory"],
  spaced: ["Repetição espaçada", "Spaced repetition"],
  syll: ["Sílabas sem sentido", "Nonsense syllables"],
  open: ["Ciência aberta", "Open science"],
  fair: ["Princípios FAIR para dados", "FAIR principles for data"],
  lit: ["Literatura brasileira", "Brazilian literature"],
  machado: ["Machado de Assis", "Machado de Assis"],
  cartomante: ["A Cartomante", "The Fortune Teller"]
} as const satisfies Record<string, Text>;

type PathNames = readonly Text[];

interface Row {
  kind: RelationKind;
  title: Text;
  band: ConfidenceBand | "unknown";
  path: PathNames;
  suggested?: true;
  directed?: true;
  percent?: number;
  keptOn?: string;
  quote?: Text;
}

const mem = names.mem;
const mod = names.mod;
const proc = names.proc;

const centerRow = {
  title: [
    "A medida de savings estima quanto a aprendizagem anterior facilita a reaprendizagem",
    "The savings measure estimates how much earlier learning eases relearning"
  ] as Text,
  path: [mem, mod, names.savings] as PathNames
};

/** The record's `N11`, in its order. */
const rows11: readonly Row[] = [
  {
    kind: "supports",
    title: [
      "Ebbinghaus reaprendeu listas de sílabas sem sentido",
      "Ebbinghaus relearned lists of nonsense syllables"
    ],
    band: "high",
    path: [mem, mod, names.repl],
    percent: 91
  },
  {
    kind: "supports",
    title: [
      "A economia na reaprendizagem cai rápido nas primeiras horas",
      "Relearning savings drop fast in the first hours"
    ],
    band: "high",
    path: [mem, mod, names.fits],
    percent: 88,
    keptOn: "2026-11-03",
    quote: [
      "“No dia seguinte, reaprender a lista exigiu um terço a menos de repetições.”",
      "“The next day, relearning the list took a third fewer repetitions.”"
    ]
  },
  {
    kind: "supports",
    title: [
      "Replicação de Murre e Dros confirma a curva de 1885",
      "Murre and Dros's replication confirms the 1885 curve"
    ],
    band: "medium",
    path: [mem, mod, names.repl]
  },
  {
    kind: "supports",
    title: [
      "Reaprender é mais rápido mesmo sem lembrança consciente",
      "Relearning is faster even without conscious recall"
    ],
    band: "low",
    path: [mem, names.lang],
    suggested: true
  },
  {
    kind: "extends",
    title: [
      "Curvas de potência ajustam melhor que exponenciais",
      "Power curves fit better than exponentials"
    ],
    band: "medium",
    path: [mem, mod, names.fits]
  },
  {
    kind: "extends",
    title: [
      "Espaçar revisões aproveita a economia residual",
      "Spacing reviews exploits the residual savings"
    ],
    band: "medium",
    path: [mem, names.spaced]
  },
  {
    kind: "exampleOf",
    title: [
      "Dados FAIR permitem reanalisar as curvas de 1885",
      "FAIR data allow reanalysing the 1885 curves"
    ],
    band: "low",
    path: [names.open, names.fair],
    suggested: true
  },
  {
    kind: "dependsOn",
    title: [
      "Sílabas sem sentido controlam o conhecimento prévio",
      "Nonsense syllables control for prior knowledge"
    ],
    band: "high",
    path: [mem, proc, names.syll]
  },
  {
    kind: "dependsOn",
    title: [
      "Critério de domínio: duas repetições sem erro",
      "Mastery criterion: two error-free repetitions"
    ],
    band: "low",
    path: [mem, proc, names.syll]
  },
  {
    kind: "related",
    title: [
      "Em “A Cartomante”, Camilo volta a crer no que esquecera",
      "In “The Fortune Teller”, Camilo comes to believe again what he had forgotten"
    ],
    band: "medium",
    path: [names.lit, names.machado, names.cartomante]
  },
  {
    kind: "contradicts",
    title: [
      "Savings superestima a retenção em listas curtas",
      "Savings overestimates retention in short lists"
    ],
    band: "medium",
    path: [mem, mod, names.savings],
    suggested: true
  }
];

type Short = readonly [Text, ConfidenceBand, (true | undefined)?, PathNames?];

const group = (kind: RelationKind, list: readonly Short[]): Row[] =>
  list.map(([title, band, suggested, path]) => ({
    kind,
    title,
    band,
    path: path ?? [mem],
    ...(suggested ? { suggested: true as const } : {})
  }));

/** In another branch at 24 and 40 (T212 round 3), so the dense dial draws its ↗ after a label. */
const food = [["Alimentação e cultura", "Food and culture"]] as PathNames;

/** The record's `N40`, in its order (13 supports, 7 extends, 4 exampleOf, 5 dependsOn, 8 related, 3 contradicts). */
const rows40: readonly Row[] = [
  ...group("supports", [
    [rows11[0]!.title, "high"],
    [rows11[1]!.title, "high"],
    [rows11[2]!.title, "medium"],
    [
      [
        "Nelson mediu savings em itens que ninguém lembrava",
        "Nelson measured savings on items nobody remembered"
      ],
      "high"
    ],
    [
      [
        "A medida independe do material aprendido",
        "The measure does not depend on the learned material"
      ],
      "medium"
    ],
    [
      [
        "Replicações online reproduzem a economia de 1885",
        "Online replications reproduce the 1885 savings"
      ],
      "high"
    ],
    [
      ["Listas longas geram mais economia por item", "Long lists yield more savings per item"],
      "medium"
    ],
    [
      ["Savings aparece até 30 dias depois da lista", "Savings shows up to 30 days after the list"],
      "medium"
    ],
    [
      [
        "Savings é robusto em línguas sem relação com o alemão",
        "Savings is robust in languages unrelated to German"
      ],
      "medium"
    ],
    [
      [
        "Savings cresce com o número de repetições iniciais",
        "Savings grows with the number of initial repetitions"
      ],
      "medium"
    ],
    [rows11[3]!.title, "low", true],
    [
      [
        "Pacientes amnésicos ainda mostram economia ao reaprender",
        "Amnesic patients still show savings when relearning"
      ],
      "low"
    ],
    [
      ["A economia aparece também em tarefas motoras", "Savings also appears in motor tasks"],
      "low",
      true
    ]
  ]),
  ...group("extends", [
    [
      [
        "Medidas indiretas detectam memória que a recordação não vê",
        "Indirect measures detect memory that recall does not see"
      ],
      "high"
    ],
    [rows11[4]!.title, "medium"],
    [rows11[5]!.title, "medium"],
    [
      [
        "Reaprender fortalece o traço mais que estudar de novo",
        "Relearning strengthens the trace more than studying again"
      ],
      "medium"
    ],
    [
      [
        "Savings orienta o intervalo da próxima revisão",
        "Savings guides the interval to the next review"
      ],
      "medium"
    ],
    [
      ["A lei de Jost decorre da economia desigual", "Jost's law follows from uneven savings"],
      "low"
    ],
    [
      ["A economia prevê o esquecimento de longo prazo", "Savings predicts long-term forgetting"],
      "low"
    ]
  ]),
  ...group("exampleOf", [
    [
      ["Reaprender a tocar uma peça depois de anos", "Relearning to play a piece after years"],
      "medium"
    ],
    [["Voltar a falar a língua da infância", "Speaking the childhood language again"], "medium"],
    [
      ["Reaprender o caminho de casa após uma mudança", "Relearning the way home after moving"],
      "low"
    ],
    [rows11[6]!.title, "low", true, rows11[6]!.path]
  ]),
  ...group("dependsOn", [
    [rows11[7]!.title, "high"],
    [
      [
        "Critério de domínio: duas repetições sem erro",
        "Mastery criterion: two error-free repetitions"
      ],
      "medium"
    ],
    [["Listas equivalentes em dificuldade", "Lists of equivalent difficulty"], "medium"],
    [["Controle da ordem de apresentação", "Control of presentation order"], "low"],
    [["Medir o tempo de cada sessão", "Timing each session"], "low"]
  ]),
  ...group("related", [
    [rows11[9]!.title, "medium", undefined, rows11[9]!.path],
    [
      ["Linguagem e memória em falantes de herança", "Language and memory in heritage speakers"],
      "medium"
    ],
    [["Repetição espaçada no ensino de música", "Spaced repetition in music teaching"], "medium"],
    [
      [
        "Fermentação lática como saber transmitido de novo",
        "Lactic fermentation as knowledge passed on again"
      ],
      "low",
      undefined,
      food
    ],
    [["Hábitos de estudo de estudantes de medicina", "Study habits of medical students"], "low"],
    [
      [
        "Memória coletiva e reaprendizagem de tradições",
        "Collective memory and the relearning of traditions"
      ],
      "low"
    ],
    [
      [
        "O Alienista e a memória da vila de Itaguaí",
        "The Alienist and the memory of the town of Itaguaí"
      ],
      "low"
    ],
    [
      [
        "O esquecimento em Borges e a memória total de Funes",
        "Forgetting in Borges and the total memory of Funes"
      ],
      "low"
    ]
  ]),
  ...group("contradicts", [
    [
      [
        "Reconhecimento mede outra coisa que a economia",
        "Recognition measures something other than savings"
      ],
      "medium"
    ],
    [rows11[10]!.title, "medium", true],
    [
      [
        "A curva de 1885 não vale para material com sentido",
        "The 1885 curve does not hold for meaningful material"
      ],
      "low",
      true
    ]
  ])
];

/** The first `count` rows of each kind, in the order of the source set. */
function firstOfEach(rows: readonly Row[], counts: Readonly<Record<RelationKind, number>>): Row[] {
  return relationKinds.flatMap((kind) =>
    rows.filter((row) => row.kind === kind).slice(0, counts[kind])
  );
}

const picks = (rows: readonly Row[], indexes: readonly number[]): Row[] =>
  indexes.map((index) => rows[index]!);

const withoutPercent = (row: Row): Row => {
  const copy = { ...row };
  delete copy.percent;
  return copy;
};

export const neighbourSets = {
  // One of five kinds, all three bands, one suggestion: the smallest dial that still has a sector shape.
  "neighbours-5": picks(rows11, [0, 5, 6, 9, 10]),
  "neighbours-11": rows11,
  "neighbours-24": firstOfEach(rows40, {
    supports: 8,
    extends: 4,
    exampleOf: 2,
    dependsOn: 3,
    related: 4,
    contradicts: 3
  }),
  "neighbours-40": rows40,
  // The record's eleven with three confidences unknown (no calibrated band): the square mark and
  // its key entry (T212 round 3).
  "neighbours-unknown": rows11.map((row, index) =>
    [2, 5, 9].includes(index) ? withoutPercent({ ...row, band: "unknown" }) : row
  ),
  // The record's eleven with every suggestion's direction given by the decider (T212 round 4:
  // "sugerida · apoia esta nota"; the undirected form is "sugerida como apoio").
  "neighbours-directed": rows11.map((row) =>
    row.suggested ? { ...row, directed: true as const } : row
  ),
  "panel-8": picks(rows11, [0, 1, 3, 4, 6, 7, 9, 10]),
  "panel-20": firstOfEach(rows40, {
    supports: 6,
    extends: 4,
    exampleOf: 2,
    dependsOn: 3,
    related: 3,
    contradicts: 2
  })
} as const satisfies Record<string, readonly Row[]>;

export type NeighboursVariantName = keyof typeof neighbourSets;

export const neighboursVariantNames = Object.keys(neighbourSets) as NeighboursVariantName[];

/** One note, one id in every set: the position of its Portuguese title in the 40 set, then the 11 set's extras. */
const knownTitles = [...rows40, ...rows11]
  .map((row) => row.title[0])
  .filter((title, index, all) => all.indexOf(title) === index);
const noteId = (row: Row): string => fixtureId(1001 + knownTitles.indexOf(row.title[0]));

export function buildNeighbours(
  variant: NeighboursVariantName,
  language: FixtureLanguage
): NeighboursFixture {
  const rows = neighbourSets[variant];
  return {
    variant,
    layout: variant.startsWith("panel") ? "panel" : "map",
    center: {
      id: fixtureId(1000),
      title: text(centerRow.title, language),
      path: centerRow.path.map((name) => text(name, language))
    },
    neighbours: rows.map((row) => ({
      id: noteId(row),
      kind: row.kind,
      title: text(row.title, language),
      band: row.band,
      path: row.path.map((name) => text(name, language)),
      suggested: row.suggested === true,
      ...(row.directed ? { directed: true as const } : {}),
      confidencePercent: row.percent ?? null,
      keptOn: row.keptOn ?? null,
      quote: row.quote ? text(row.quote, language) : null
    })),
    total: rows.length
  };
}
