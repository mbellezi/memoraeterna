/**
 * The Ramo's fixtures: one branch as a tidy tree of topics, subtopics and notes, the selected note's
 * path to the root, and its connections. `ramo-19` reproduces the record's `gen-branch.mjs` (`TREE`,
 * `OUTSIDE`, 19 rows: the same library as the Árvore's 30 set). `ramo-40topics` is one branch with 40
 * topics and `ramo-300rows` one with exactly 300 rows, both synthetic and seeded.
 *
 * A row is the root, a topic, a subtopic, a note or a "+N" row. A "notas diretas" row is not counted
 * (the record's rows are those 19; the three direct-notes rows come on top).
 */
import {
  createRandom,
  fixtureId,
  text,
  type FixtureLanguage,
  type Random,
  type Text
} from "./lang";
import { drawKind, type RelationKind } from "./neighbours";
import { drawLength, noteTitle } from "./titles";

export type RamoNodeType = "root" | "topic" | "subtopic" | "note" | "more" | "direct";

export interface RamoRelation {
  kind: RelationKind;
  suggested: boolean;
  /** How many connections a collapsed row stands for. */
  count: number;
}

export interface RamoNode {
  id: string;
  type: RamoNodeType;
  /** The name of a root, topic, subtopic or note; empty for "+N" and direct-notes rows. */
  name: string;
  /** Notes in a topic or subtopic (and in a direct-notes row). */
  notes: number | null;
  open: boolean;
  /** On the path from the selected note to the root. */
  onPath: boolean;
  selected: boolean;
  /** The connection this row has with the selected note. */
  relation: RamoRelation | null;
  /** "+N": notes that exist but are not drawn. */
  more: number | null;
  /** A direct-notes row: whether they sit in the topic or in the area. */
  where: "topic" | "area" | null;
  children: RamoNode[];
}

export interface RamoOutside {
  id: string;
  kind: RelationKind;
  title: string;
  path: string[];
}

export interface RamoFixture {
  variant: "ramo-19" | "ramo-40topics" | "ramo-300rows";
  root: RamoNode;
  /** Connections to notes that live in other branches. */
  outside: RamoOutside[];
  /** Root, topics, subtopics, notes and "+N" rows. */
  rowCount: number;
  topicCount: number;
}

export const ramoVariantNames = ["ramo-19", "ramo-40topics", "ramo-300rows"] as const;
export type RamoVariantName = (typeof ramoVariantNames)[number];

const mem: Text = ["Memória e aprendizagem", "Memory and learning"];
const selectedTitle: Text = [
  "A medida de savings estima quanto a aprendizagem anterior facilita a reaprendizagem",
  "The savings measure estimates how much earlier learning eases relearning"
];

interface Draft {
  type: RamoNodeType;
  name?: Text | string;
  notes?: number;
  open?: boolean;
  path?: boolean;
  selected?: boolean;
  rel?: { kind: RelationKind; suggested?: true; count?: number };
  more?: number;
  where?: "topic" | "area";
  kids?: Draft[];
}

const note = (name: Text, rel?: Draft["rel"]): Draft => ({
  type: "note",
  name,
  ...(rel ? { rel } : {})
});

const MOCK: Draft = {
  type: "root",
  name: mem,
  notes: 168,
  open: true,
  path: true,
  kids: [
    {
      type: "topic",
      name: ["Modelos da curva do esquecimento", "Forgetting-curve models"],
      notes: 46,
      open: true,
      path: true,
      kids: [
        {
          type: "subtopic",
          name: ["Medida de savings", "Savings measure"],
          notes: 14,
          open: true,
          path: true,
          kids: [
            { type: "note", name: selectedTitle, selected: true, path: true },
            note(
              [
                "Savings superestima a retenção em listas curtas",
                "Savings overestimates retention in short lists"
              ],
              { kind: "contradicts", suggested: true }
            ),
            { type: "more", more: 12 }
          ]
        },
        {
          type: "subtopic",
          name: ["Ajustes exponenciais e de potência", "Exponential and power fits"],
          notes: 12,
          open: true,
          kids: [
            note(
              [
                "Curvas de potência ajustam melhor que exponenciais",
                "Power curves fit better than exponentials"
              ],
              { kind: "extends" }
            ),
            note(
              [
                "A economia na reaprendizagem cai rápido nas primeiras horas",
                "Relearning savings drop fast in the first hours"
              ],
              { kind: "supports" }
            ),
            { type: "more", more: 10 }
          ]
        },
        {
          type: "subtopic",
          name: ["Replicações de Ebbinghaus", "Ebbinghaus replications"],
          notes: 11,
          open: true,
          kids: [
            note(
              [
                "Ebbinghaus reaprendeu listas de sílabas sem sentido",
                "Ebbinghaus relearned lists of nonsense syllables"
              ],
              { kind: "supports" }
            ),
            note(
              [
                "Replicação de Murre e Dros confirma a curva de 1885",
                "Murre and Dros's replication confirms the 1885 curve"
              ],
              { kind: "supports" }
            ),
            { type: "more", more: 9 }
          ]
        },
        { type: "direct", notes: 9, where: "topic" }
      ]
    },
    {
      type: "topic",
      name: ["Procedimentos experimentais de memória", "Memory experimental procedures"],
      notes: 38,
      open: true,
      kids: [
        {
          type: "subtopic",
          name: ["Sílabas sem sentido", "Nonsense syllables"],
          notes: 13,
          rel: { kind: "dependsOn", count: 2 }
        },
        { type: "subtopic", name: ["Intervalos de retenção", "Retention intervals"], notes: 11 },
        { type: "direct", notes: 14, where: "topic" }
      ]
    },
    {
      type: "topic",
      name: ["Repetição espaçada", "Spaced repetition"],
      notes: 31,
      rel: { kind: "extends", count: 1 }
    },
    {
      type: "topic",
      name: ["Linguagem e memória", "Language and memory"],
      notes: 26,
      rel: { kind: "supports", suggested: true, count: 1 }
    },
    { type: "direct", notes: 27, where: "area" }
  ]
};

const MOCK_OUTSIDE: readonly {
  kind: RelationKind;
  title: Text;
  path: readonly Text[];
}[] = [
  {
    kind: "exampleOf",
    title: [
      "Dados FAIR permitem reanalisar as curvas de 1885",
      "FAIR data allow reanalysing the 1885 curves"
    ],
    path: [
      ["Ciência aberta", "Open science"],
      ["Princípios FAIR para dados", "FAIR principles for data"]
    ]
  },
  {
    kind: "related",
    title: [
      "Em “A Cartomante”, Camilo volta a crer no que esquecera",
      "In “The Fortune Teller”, Camilo comes to believe again what he had forgotten"
    ],
    path: [
      ["Literatura brasileira", "Brazilian literature"],
      ["Machado de Assis", "Machado de Assis"],
      ["A Cartomante", "The Fortune Teller"]
    ]
  }
];

function materialize(
  draft: Draft,
  language: FixtureLanguage,
  next: () => string,
  onPath = false
): RamoNode {
  const name =
    draft.name === undefined
      ? ""
      : typeof draft.name === "string"
        ? draft.name
        : text(draft.name, language);
  return {
    id: next(),
    type: draft.type,
    name,
    notes: draft.notes ?? null,
    open: draft.open === true,
    onPath: draft.path === true || onPath,
    selected: draft.selected === true,
    relation: draft.rel
      ? {
          kind: draft.rel.kind,
          suggested: draft.rel.suggested === true,
          count: draft.rel.count ?? 1
        }
      : null,
    more: draft.more ?? null,
    where: draft.where ?? null,
    children: (draft.kids ?? []).map((kid) => materialize(kid, language, next))
  };
}

/** The rows the record counts: everything but the direct-notes rows. */
export function ramoRows(node: RamoNode): number {
  return (
    (node.type === "direct" ? 0 : 1) + node.children.reduce((sum, kid) => sum + ramoRows(kid), 0)
  );
}

const topicsOf = (root: RamoNode): RamoNode[] =>
  root.children.filter((child) => child.type === "topic");

// ---------------------------------------------------------------------------------------------
// The synthetic branches.

const topicWords: readonly Text[] = [
  ["Prática de recuperação", "Retrieval practice"],
  ["Sono e consolidação", "Sleep and consolidation"],
  ["Memória de trabalho", "Working memory"],
  ["Algoritmos de intervalo", "Interval algorithms"],
  ["Efeito de testagem", "Testing effect"],
  ["Dificuldades desejáveis", "Desirable difficulties"],
  ["Interferência proativa", "Proactive interference"],
  ["Memória episódica", "Episodic memory"],
  ["Esquecimento adaptativo", "Adaptive forgetting"],
  ["Pistas contextuais", "Contextual cues"]
];
const subtopicWords: readonly Text[] = [
  ["Testes frequentes", "Frequent tests"],
  ["Feedback imediato", "Immediate feedback"],
  ["Cartões de estudo", "Flashcards"],
  ["Revisão expandida", "Expanding review"],
  ["Sonhos e memória", "Dreams and memory"],
  ["Cochilos", "Naps"],
  ["Capacidade e carga", "Capacity and load"],
  ["Treino cognitivo", "Cognitive training"],
  ["Recordação livre", "Free recall"],
  ["Reconhecimento", "Recognition"]
];

const topicLabel = (index: number): Text => {
  const base = topicWords[index % topicWords.length]!;
  const round = Math.floor(index / topicWords.length);
  return round === 0 ? base : [`${base[0]} ${round + 1}`, `${base[1]} ${round + 1}`];
};
const subtopicLabel = (index: number): Text => {
  const base = subtopicWords[index % subtopicWords.length]!;
  const round = Math.floor(index / subtopicWords.length);
  return round === 0 ? base : [`${base[0]} ${round + 1}`, `${base[1]} ${round + 1}`];
};

interface Builder {
  random: Random;
  language: FixtureLanguage;
  next: () => string;
  topic: number;
  sub: number;
}

const plainTitle = (b: Builder): Text => {
  // One seed for both languages, so the two titles have the same shape.
  const seed = b.random.int(1, 2_000_000_000);
  const length = drawLength(b.random);
  return [
    noteTitle(createRandom(seed), "pt-BR", length),
    noteTitle(createRandom(seed), "en", length)
  ];
};

function noteDraft(b: Builder, selected = false): Draft {
  return {
    type: "note",
    name: plainTitle(b),
    ...(selected ? { selected: true, path: true } : { rel: { kind: drawKind(b.random) } })
  };
}

function subtopicDraft(b: Builder, open: boolean, withSelected: boolean): Draft {
  const index = b.sub++;
  const notes = b.random.int(6, 40);
  const draft: Draft = { type: "subtopic", name: subtopicLabel(index), notes };
  if (!open) {
    if (b.random.next() < 0.3) draft.rel = { kind: drawKind(b.random), count: b.random.int(1, 3) };
    return draft;
  }
  const shown = b.random.int(2, 4);
  draft.open = true;
  draft.kids = [
    ...Array.from({ length: shown }, (_, k) => noteDraft(b, withSelected && k === 0)),
    { type: "more", more: Math.max(1, notes - shown) }
  ];
  if (withSelected) draft.path = true;
  return draft;
}

function topicDraft(b: Builder, open: boolean, withSelected: boolean): Draft {
  const index = b.topic++;
  const draft: Draft = { type: "topic", name: topicLabel(index), notes: b.random.int(12, 120) };
  if (!open) {
    if (b.random.next() < 0.3)
      draft.rel = {
        kind: drawKind(b.random),
        ...(b.random.next() < 0.3 ? { suggested: true as const } : {}),
        count: b.random.int(1, 4)
      };
    return draft;
  }
  const subs = b.random.int(2, 4);
  draft.open = true;
  draft.kids = Array.from({ length: subs }, (_, k) =>
    subtopicDraft(b, k < 2, withSelected && k === 0)
  );
  if (withSelected) draft.path = true;
  return draft;
}

const countRows = (draft: Draft): number =>
  (draft.type === "direct" ? 0 : 1) + (draft.kids ?? []).reduce((a, kid) => a + countRows(kid), 0);

function syntheticRoot(
  variant: "ramo-40topics" | "ramo-300rows",
  language: FixtureLanguage
): Draft {
  const b: Builder = {
    random: createRandom(variant === "ramo-40topics" ? 4040 : 3000),
    language,
    next: () => "",
    topic: 0,
    sub: 0
  };
  const kids: Draft[] = [];
  if (variant === "ramo-40topics") {
    // 40 topics: the first four open (the first on the selected path), the rest collapsed.
    for (let t = 0; t < 40; t += 1) kids.push(topicDraft(b, t < 4, t === 0));
  } else {
    // 300 rows exactly: open topics while they fit, then collapsed topics to the last row.
    let rows = 1;
    for (let t = 0; rows < 300; t += 1) {
      let draft = topicDraft(b, t < 12, t === 0);
      if (rows + countRows(draft) > 300)
        draft = { type: "topic", name: topicLabel(b.topic - 1), notes: 20 };
      kids.push(draft);
      rows += countRows(draft);
    }
  }
  kids.push({ type: "direct", notes: 31, where: "area" });
  return { type: "root", name: mem, notes: 168, open: true, path: true, kids };
}

function syntheticOutside(variant: string, language: FixtureLanguage): RamoOutside[] {
  const random = createRandom(variant.length * 977);
  return Array.from({ length: 4 }, (_, index) => ({
    id: fixtureId(5000 + index),
    kind: drawKind(random),
    title: noteTitle(random, language, "medium"),
    path: [text(["Ciência aberta", "Open science"], language)]
  }));
}

export function buildRamo(variant: RamoVariantName, language: FixtureLanguage): RamoFixture {
  let counter = 0;
  const next = () => fixtureId(4000 + counter++);
  const draft = variant === "ramo-19" ? MOCK : syntheticRoot(variant, language);
  const root = materialize(draft, language, next, false);
  const outside: RamoOutside[] =
    variant === "ramo-19"
      ? MOCK_OUTSIDE.map((item, index) => ({
          id: fixtureId(5000 + index),
          kind: item.kind,
          title: text(item.title, language),
          path: item.path.map((name) => text(name, language))
        }))
      : syntheticOutside(variant, language);
  return {
    variant,
    root,
    outside,
    rowCount: ramoRows(root),
    topicCount: topicsOf(root).length
  };
}
