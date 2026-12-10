// Writes the screen fixtures of the Grafo's whole-library views (F7): fictitious libraries in the
// shape `relations.library` answers, a medium one (about 400 notes in 9 areas, two levels of topics,
// about 1,100 relations) and a tiny one (74 notes in 6 areas). Deterministic: the same seed always
// writes the same files; run it again after a change to the read's shape.
//   npx tsx scripts/fixtures/library-graph.ts
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  RelationsLibraryResultSchema,
  type RelationsLibraryEdge,
  type RelationsLibraryNote,
  type RelationsLibraryResult,
  type RelationsLibraryTopic
} from "../../apps/desktop/src/shared/ipc-relations-library.js";

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

function seeded(seed: number) {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An area: its name, its notes, and its topics (each a name and its share of the area's notes). */
type AreaPlan = [string, number, string[]];

const medium: AreaPlan[] = [
  [
    "Memória e aprendizagem",
    66,
    ["Repetição espaçada", "Efeito de testagem", "Sono e consolidação", "Atenção", "Esquecimento"]
  ],
  [
    "Linguagem e escrita",
    60,
    ["Poesia concreta", "Crônica", "Modernismo de 1922", "Machado de Assis"]
  ],
  ["História da ciência", 54, ["Darwin e a evolução", "Química", "Revolução científica"]],
  [
    "Fermentação e cozinha",
    48,
    ["Conservas e picles", "Queijos", "Pães de fermentação natural", "Kombucha"]
  ],
  ["Nutrição e metabolismo", 40, ["Fibras", "Jejum", "Proteínas"]],
  ["Cidades e mobilidade", 36, ["Ruas seguras", "Sombra e calor", "Transporte público"]],
  ["Ecologia e clima", 34, ["Florestas", "Oceanos", "Solo"]],
  ["Filosofia da mente", 30, ["Consciência", "Livre-arbítrio"]],
  ["Música e ritmo", 26, ["Ritmo e métrica", "Harmonia", "Samba"]]
];

const tiny: AreaPlan[] = [
  ["Memória e aprendizagem", 18, ["Repetição espaçada", "Sono e consolidação"]],
  ["Fermentação e cozinha", 14, ["Queijos", "Kombucha"]],
  ["História da ciência", 12, ["Darwin e a evolução", "Química"]],
  ["Cidades e mobilidade", 10, ["Ruas seguras", "Transporte público"]],
  ["Música e ritmo", 9, ["Samba", "Harmonia"]],
  ["Filosofia da mente", 8, ["Consciência"]]
];

/**
 * Titles a person writes: a claim or a question about the topic, never "nota 3". The topic leads, so
 * no article has to agree with it.
 */
const templates = [
  (topic: string) => `${topic}: o que a pesquisa mostra`,
  (topic: string) => `${topic}: por que funciona`,
  (topic: string) => `${topic}: os limites`,
  (topic: string) => `${topic} na prática do dia a dia`,
  (topic: string) => `${topic}: um experimento clássico`,
  (topic: string) => `${topic}: críticas comuns`,
  (topic: string) => `${topic}: as origens`,
  (topic: string) => `${topic} em números`,
  (topic: string) => `${topic}: mitos frequentes`,
  (topic: string) => `${topic}: como medir`,
  (topic: string) => `${topic} e a vida na cidade`,
  (topic: string) => `${topic}: três perguntas abertas`,
  (topic: string) => `${topic}: o que muda com o tempo`,
  (topic: string) => `${topic} segundo quem pratica`,
  (topic: string) => `${topic}: quando falha`,
  (topic: string) => `${topic}: uma história curta`,
  (topic: string) => `${topic} e o corpo`,
  (topic: string) => `${topic}: exemplos brasileiros`
];

const types: [string, RelationsLibraryEdge["stance"], boolean][] = [
  ["supports", "supports", true],
  ["extends", "extends", true],
  ["example_of", "example_of", true],
  ["depends_on", "depends_on", true],
  ["related", "related", false],
  ["contradicts", "contradicts", false]
];
const typeWeights = [0.26, 0.22, 0.14, 0.1, 0.2, 0.08];

function build(plan: AreaPlan[], seed: number, unplaced: number, edgeTarget: number) {
  const rnd = seeded(seed);
  let next = 1;
  const topics: RelationsLibraryTopic[] = [];
  const leaves: { id: string; area: string; title: string; weight: number }[] = [];
  plan.forEach(([area, notes, children], areaRank) => {
    const areaId = uuid(next++);
    const areaHue = areaRank % 6;
    topics.push({
      id: areaId,
      parentId: null,
      depth: 1,
      title: area,
      hue: areaHue,
      areaId,
      notes
    });
    // A few notes sit on the area itself, the rest in its topics.
    leaves.push({ id: areaId, area: areaId, title: area, weight: 0.08 });
    children.forEach((child, rank) => {
      const id = uuid(next++);
      topics.push({
        id,
        parentId: areaId,
        depth: 2,
        title: child,
        hue: (areaHue + 1 + (rank % 5)) % 6,
        areaId,
        notes: 0
      });
      leaves.push({ id, area: areaId, title: child, weight: 0.92 / children.length });
    });
  });

  const notes: (Omit<RelationsLibraryNote, "createdAt" | "sourceId"> & {
    area: string | null;
    used: number;
  })[] = [];
  const titles = new Set<string>();
  const titleFor = (topic: string) => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const title = templates[Math.floor(rnd() * templates.length)]!(topic);
      if (!titles.has(title)) {
        titles.add(title);
        return title;
      }
    }
    let n = 2;
    while (titles.has(`${topic} (${n})`)) n += 1;
    titles.add(`${topic} (${n})`);
    return `${topic} (${n})`;
  };
  plan.forEach(([, count], areaRank) => {
    const areaId = topics.filter((topic) => topic.depth === 1)[areaRank]!.id;
    const mine = leaves.filter((leaf) => leaf.area === areaId);
    for (let i = 0; i < count; i += 1) {
      // Weighted pick of the note's topic.
      let roll = rnd();
      let leaf = mine[0]!;
      for (const candidate of mine) {
        roll -= candidate.weight;
        if (roll <= 0) {
          leaf = candidate;
          break;
        }
      }
      notes.push({
        id: uuid(10_000 + notes.length),
        title: titleFor(leaf.title),
        topicId: leaf.id,
        degree: 0,
        area: areaId,
        used: 0
      });
    }
  });
  for (let i = 0; i < unplaced; i += 1)
    notes.push({
      id: uuid(10_000 + notes.length),
      title: titleFor(["Ideias soltas", "Leituras para depois", "Perguntas abertas"][i % 3]!),
      topicId: null,
      degree: 0,
      area: null,
      used: 0
    });
  for (const topic of topics)
    if (topic.depth === 2) topic.notes = notes.filter((note) => note.topicId === topic.id).length;

  // Relations: mostly within a topic, then within an area, a few across the library; a few notes
  // gather many (hubs), and a few have none.
  const pairs = new Set<string>();
  const edges: RelationsLibraryEdge[] = [];
  const hubs = new Set(notes.filter(() => rnd() < 0.06).map((note) => note.id));
  const lonely = new Set(
    notes.filter((note) => !hubs.has(note.id) && rnd() < 0.04).map((n) => n.id)
  );
  const pick = (pool: typeof notes) => {
    // Hubs are three times as likely to be picked.
    const weights = pool.map((note) => (hubs.has(note.id) ? 3 : 1));
    let roll = rnd() * weights.reduce((sum, value) => sum + value, 0);
    for (let at = 0; at < pool.length; at += 1) {
      roll -= weights[at]!;
      if (roll <= 0) return pool[at]!;
    }
    return pool.at(-1)!;
  };
  const open = notes.filter((note) => !lonely.has(note.id));
  let guard = 0;
  while (edges.length < edgeTarget && guard < edgeTarget * 50) {
    guard += 1;
    const from = pick(open);
    const roll = rnd();
    const pool =
      roll < 0.5
        ? open.filter((note) => note.topicId === from.topicId && note.id !== from.id)
        : roll < 0.85
          ? open.filter((note) => note.area === from.area && note.id !== from.id)
          : open.filter((note) => note.area !== from.area);
    if (pool.length === 0) continue;
    const to = pick(pool);
    const [a, b] = from.id < to.id ? [from.id, to.id] : [to.id, from.id];
    if (pairs.has(`${a}|${b}`)) continue;
    pairs.add(`${a}|${b}`);
    let typeRoll = rnd();
    let at = 0;
    while (at < typeWeights.length - 1 && typeRoll > typeWeights[at]!) {
      typeRoll -= typeWeights[at]!;
      at += 1;
    }
    const [type, stance, directed] = types[at]!;
    const suggested = rnd() < 0.14;
    const way = rnd();
    edges.push({
      id: uuid(100_000 + edges.length),
      a,
      b,
      direction: !directed
        ? "symmetric"
        : way < 0.4
          ? "lo_to_hi"
          : way < 0.8
            ? "hi_to_lo"
            : "unknown",
      type,
      stance,
      band: suggested ? "suggest" : rnd() < 0.7 ? "apply" : null,
      suggested
    });
    for (const id of [a, b]) notes.find((note) => note.id === id)!.degree += 1;
  }
  // The read's orders: notes by degree, then id; relations strongest first (connections, then
  // suggestions), then id; topics by depth, then title, then id.
  notes.sort((left, right) => right.degree - left.degree || (left.id < right.id ? -1 : 1));
  edges.sort(
    (left, right) =>
      Number(left.suggested) - Number(right.suggested) || (left.id < right.id ? -1 : 1)
  );
  topics.sort(
    (left, right) =>
      left.depth - right.depth ||
      left.title.localeCompare(right.title, "pt-BR") ||
      (left.id < right.id ? -1 : 1)
  );
  // When each note was made and from which source, from a stream of their own, so the library above
  // stays the one it was: up to 120 days before the screens' clock (2026-11-23), a few in its last
  // week; two or three sources per topic, a few gone (null).
  const later = seeded(seed + 7);
  const clock = Date.parse("2026-11-23T12:00:00Z");
  const sources = new Map<string, string[]>();
  let sourceNext = 50_000;
  const sourceOf = (topic: string | null) => {
    const key = topic ?? "unplaced";
    let pool = sources.get(key);
    if (!pool) {
      pool = Array.from({ length: 2 + Math.floor(later() * 2) }, () => uuid(sourceNext++));
      sources.set(key, pool);
    }
    return later() < 0.05 ? null : pool[Math.floor(later() * pool.length)]!;
  };
  const made = new Map(
    notes.map((note) => {
      const days = later() < 0.08 ? later() * 6 : 7 + later() * 113;
      const createdAt = new Date(clock - Math.round(days * 86_400_000)).toISOString();
      return [note.id, { createdAt, sourceId: sourceOf(note.topicId) }] as const;
    })
  );
  const result: RelationsLibraryResult = {
    topics,
    notes: notes.map(({ id, title, topicId, degree }) => ({
      id,
      title,
      topicId,
      degree,
      ...made.get(id)!
    })),
    edges,
    noteTotal: notes.length,
    relationTotal: edges.length,
    truncated: false
  };
  return RelationsLibraryResultSchema.parse(result);
}

const folder = resolve(
  import.meta.dirname,
  "../../apps/desktop/src/renderer/workspace/destinations/map/library/__fixtures__"
);
const write = (name: string, value: RelationsLibraryResult) =>
  writeFileSync(resolve(folder, name), `${JSON.stringify(value, null, 2)}\n`);

const mediumLibrary = build(medium, 20261210, 6, 1100);
write("library-medium.json", mediumLibrary);
const tinyLibrary = build(tiny, 20261211, 3, 150);
write("library-tiny.json", tinyLibrary);
console.log(
  `medium: ${mediumLibrary.notes.length} notes, ${mediumLibrary.edges.length} relations; ` +
    `tiny: ${tinyLibrary.notes.length} notes, ${tinyLibrary.edges.length} relations`
);
