import type { ObjectResolved } from "@app/domain";

import type { HomeDigest } from "../../../../shared/ipc-home";
import { item, summary, uuid } from "../../../components/inbox/inbox-fixtures";

/**
 * Home's digest as the tests and the screens tool read it: the design record's day (§17 fixture):
 * three sources arrived since yesterday evening, one still generating, nine changes by the Jardineiro,
 * four decisions and the tree with Nutrição too big. Titles are the person's own content, so they
 * stay in Portuguese in every language.
 */

/**
 * The tree of gate U2's live capture (one paper, 85 notes, six roots): long pt-BR names that end in
 * the same word, the case that ran the strip's labels to four lines at 960 px.
 */
export const liveShape: HomeDigest["shape"] = {
  hasTree: true,
  notes: 85,
  unsorted: 0,
  topics: 6,
  depth: 1,
  violations: { hard: 0, soft: 0 },
  outOfBounds: 0,
  // The brief above says 30 notes arrived and 29 have a place: "new this week" counts those placed
  // notes (`topicNewItemsSql`), never fewer (gate U2's live base read "1" beside "85").
  arrivalsThisWeek: 29,
  roots: [
    ["Replicação experimental do esquecimento", 23],
    ["Procedimentos de aprendizagem e reprodução", 17],
    ["Desenho experimental da retenção", 14],
    ["Dinâmica temporal e serial do esquecimento", 14],
    ["Modelagem matemática do esquecimento", 11],
    ["Método da economia na memória", 6]
  ].map(([title, notes], index) => ({
    id: uuid(60 + index),
    title: title as string,
    notes: notes as number,
    topics: 1,
    health: "good" as const
  }))
};

/**
 * The deep live capture's tree (T233 V2, round 3): 72 notes, one area with its subtopics and three
 * smaller roots, and three notes on the tree's root itself, which have no place ("Sem lugar"). The
 * strip must add up: 40 + 18 + 7 + 4 placed, 3 without a place, 72 printed.
 */
export const unsortedShape: HomeDigest["shape"] = {
  hasTree: true,
  notes: 72,
  unsorted: 3,
  topics: 8,
  depth: 2,
  violations: { hard: 0, soft: 0 },
  outOfBounds: 0,
  arrivalsThisWeek: 72,
  roots: (
    [
      ["Curva do esquecimento", 40, 5],
      ["Experimento de aprendizagem e retenção", 18, 1],
      ["Medida de economia e memória implícita", 7, 1],
      ["Posição serial e esquecimento", 4, 1]
    ] as const
  ).map(([title, notes, topics], index) => ({
    id: uuid(80 + index),
    title,
    notes,
    topics,
    health: "good" as const
  }))
};

/** `hours` before `now`, as the ISO text the digest uses. */
export const hoursBefore = (now: number, hours: number): string =>
  new Date(now - hours * 3_600_000).toISOString();

const topic = (n: number, title: string) => ({ kind: "topic" as const, id: uuid(n), title });

const resolved = (
  kind: ObjectResolved["kind"],
  n: number,
  title: string,
  extra: Partial<ObjectResolved> = {}
): ObjectResolved => ({
  address: `memora://${kind}/${uuid(n)}`,
  kind,
  title,
  status: "current",
  preview: "",
  updatedAt: "2026-11-11T09:00:00.000Z",
  ...extra
});

export const ids = {
  generatingSource: uuid(101),
  placedSource: uuid(102),
  deepSource: uuid(103),
  question: uuid(201)
} as const;

/** The digest's `since` in hours before now: the last visit, which the screen's clock reads too. */
export const sinceHours = 26;

export function homeDigest(
  now: number,
  options: { calm?: boolean; firstRun?: boolean } = {}
): HomeDigest {
  const empty = options.firstRun === true;
  const calm = options.calm === true;
  const since = hoursBefore(now, sinceHours);
  const shape = {
    hasTree: !empty,
    notes: empty ? 0 : 412,
    unsorted: 0,
    topics: empty ? 0 : 38,
    depth: empty ? 0 : 4,
    violations: { hard: 1, soft: 0 },
    outOfBounds: 1,
    arrivalsThisWeek: calm ? 0 : 41,
    roots: empty
      ? []
      : [
          {
            id: uuid(1),
            title: "Ciências da vida",
            notes: 128,
            topics: 11,
            health: "good" as const
          },
          { id: uuid(2), title: "Nutrição", notes: 96, topics: 9, health: "violation" as const },
          {
            id: uuid(3),
            title: "Planejamento urbano",
            notes: 84,
            topics: 8,
            health: "good" as const
          },
          { id: uuid(4), title: "Teoria musical", notes: 70, topics: 6, health: "good" as const },
          {
            id: uuid(5),
            title: "História da ciência",
            notes: 34,
            topics: 4,
            health: "attention" as const
          }
        ]
  };
  const trail = [
    {
      address: `memora://note/${uuid(303)}`,
      kind: "note" as const,
      title: "O ácido lático inibe patógenos ao baixar o pH",
      parentAddress: `memora://topic/${uuid(12)}`,
      openedAt: hoursBefore(now, 23.5),
      summary: resolved("note", 303, "O ácido lático inibe patógenos ao baixar o pH")
    },
    {
      address: `memora://topic/${uuid(12)}`,
      kind: "topic" as const,
      title: "Fermentação lática",
      parentAddress: null,
      openedAt: hoursBefore(now, 23.7),
      summary: resolved("topic", 12, "Fermentação lática")
    },
    {
      address: `memora://source/${uuid(302)}`,
      kind: "source" as const,
      title: "Microbiologia dos alimentos, cap. 3",
      parentAddress: null,
      openedAt: hoursBefore(now, 23.9),
      summary: resolved("source", 302, "Microbiologia dos alimentos, cap. 3")
    }
  ];
  return {
    since,
    firstRun: empty,
    continue: empty ? [] : trail,
    new:
      calm || empty
        ? {
            sources: { total: 0, items: [] },
            notes: { total: 0, placed: 0, unplaced: 0, items: [] }
          }
        : {
            sources: {
              total: 3,
              items: [
                {
                  createdAt: hoursBefore(now, 2),
                  object: resolved(
                    "source",
                    101,
                    "Ruas completas: lições de duas cidades andinas",
                    {
                      counts: { notes: 7, passages: 40 },
                      path: []
                    }
                  )
                },
                {
                  createdAt: hoursBefore(now, 5),
                  object: resolved("source", 102, "Ritmo e síncope no choro", {
                    counts: { notes: 9, passages: 31 },
                    path: [topic(1, ""), topic(4, "Teoria musical"), topic(41, "Ritmo")]
                  })
                },
                {
                  createdAt: hoursBefore(now, 24),
                  object: resolved("source", 103, "Kefir e kombucha em casa", {
                    counts: { notes: 14, passages: 52 },
                    path: [
                      topic(1, ""),
                      topic(9, "Ciências da vida"),
                      topic(10, "Microbiologia"),
                      topic(11, "Fermentação"),
                      topic(12, "Fermentação lática")
                    ]
                  })
                }
              ]
            },
            notes: { total: 30, placed: 29, unplaced: 1, items: [] }
          },
    inbox:
      calm || empty
        ? { total: 0, top: [] }
        : {
            total: 4,
            top: [
              {
                kind: "review",
                id: `topic:${uuid(901)}`,
                risk: "high",
                at: hoursBefore(now, 8),
                item: item("review", {
                  id: `topic:${uuid(901)}`,
                  variant: "topic",
                  changeSet: summary({
                    kind: "topic",
                    id: uuid(901),
                    titleKey: "topics.changeSets.proposal",
                    titleParams: { items: 85 }
                  }),
                  objects: [{ kind: "topic", id: uuid(2), title: "Nutrição" }]
                })
              },
              {
                kind: "contradiction",
                id: uuid(20),
                risk: "medium",
                at: hoursBefore(now, 10),
                item: item("contradiction", {
                  objects: [
                    { kind: "note", id: uuid(21), title: "Gordura saturada eleva o LDL (2014)" },
                    { kind: "note", id: uuid(22), title: "Gordura saturada e coração (2020)" }
                  ]
                })
              },
              {
                kind: "suggestion",
                id: uuid(30),
                risk: "medium",
                at: hoursBefore(now, 11),
                item: item("suggestion", {
                  id: uuid(30),
                  objects: [
                    { kind: "note", id: uuid(31), title: "A acidez inibe patógenos" },
                    { kind: "note", id: uuid(32), title: "Fermentação conserva alimentos" }
                  ]
                })
              },
              {
                kind: "duplicate",
                id: uuid(40),
                risk: "low",
                at: hoursBefore(now, 12),
                item: item("duplicate", {
                  objects: [
                    { kind: "note", id: uuid(41), title: "Kefir de água" },
                    { kind: "note", id: uuid(42), title: "Kefir de água em casa" }
                  ]
                })
              }
            ]
          },
    questions: empty
      ? []
      : [
          {
            id: ids.question,
            text: "Por que a acidez impede o crescimento de bactérias patogênicas?",
            scope: { kind: "topic", topicId: uuid(12) },
            status: "complete" as const,
            createdAt: hoursBefore(now, 22),
            answerCount: 1
          },
          {
            id: uuid(202),
            text: "Quais fontes falam de síncope no choro?",
            scope: { kind: "library" },
            status: "complete" as const,
            createdAt: hoursBefore(now, 30),
            answerCount: 1
          }
        ],
    growth: [],
    shape,
    gardener:
      calm || empty
        ? { count: 0, top: [] }
        : {
            count: 9,
            top: [
              summary({
                kind: "topic",
                id: uuid(801),
                titleKey: "topics.changeSets.place",
                titleParams: { items: 30 },
                risk: "low",
                status: "applied",
                undo: "available",
                at: hoursBefore(now, 1)
              }),
              summary({
                kind: "topic",
                id: uuid(802),
                titleKey: "topics.changeSets.rebalance",
                titleParams: { operations: 3, items: 22 },
                risk: "medium",
                status: "applied",
                undo: "blocked",
                at: hoursBefore(now, 3)
              }),
              summary({
                kind: "topic",
                id: uuid(803),
                titleKey: "topics.changeSets.naming",
                titleParams: { topics: 2 },
                risk: "low",
                status: "applied",
                undo: "available",
                at: hoursBefore(now, 6)
              })
            ]
          }
  };
}
