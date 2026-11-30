// Writes the Atlas lens's screen fixture (F7): a fictitious library laid out by the product's own
// layout, so the screens tool and the tests draw what the app draws. Deterministic: run it again
// after a change to the layout or to the read's shape.
//   npx tsx scripts/fixtures/atlas-lens.ts
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type { TopicAtlasRows } from "@app/db";

import { assembleAtlas } from "../../apps/desktop/src/main/services/topics-atlas-ipc.js";
import { computeAtlasLayout } from "../../apps/desktop/src/main/workers/atlas-layout.worker.js";

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const dim = 32;

let seed = 20261130;
const rnd = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const direction = () => Array.from({ length: dim }, gauss);

// Areas with their topics; a topic's third field lists its own subtopics.
const library: [string, number, [string, string[]?][]][] = [
  [
    "Memória e aprendizagem",
    96,
    [
      ["Repetição espaçada", ["Curva do esquecimento", "Intervalos"]],
      ["Efeito de testagem"],
      ["Sono e consolidação"],
      ["Atenção"]
    ]
  ],
  [
    "Linguagem e escrita",
    80,
    [
      ["Poesia concreta"],
      ["Crônica"],
      ["Modernismo de 1922"],
      ["Machado de Assis", ["Contos", "Romances"]]
    ]
  ],
  [
    "História da ciência",
    76,
    [
      ["Darwin e a evolução"],
      ["Química", ["Tabela periódica", "Reações"]],
      ["Revolução científica"]
    ]
  ],
  [
    "Fermentação e cozinha",
    70,
    [["Conservas e picles"], ["Queijos"], ["Pães de fermentação natural"], ["Kombucha"]]
  ],
  ["Nutrição e metabolismo", 50, [["Fibras"], ["Jejum"], ["Proteínas"]]],
  ["Cidades e mobilidade", 42, [["Ruas seguras"], ["Sombra e calor"], ["Transporte público"]]],
  ["Ecologia e clima", 36, [["Florestas"], ["Oceanos"], ["Solo"]]],
  ["Filosofia da mente", 34, [["Consciência"], ["Livre-arbítrio"]]],
  ["Música e ritmo", 30, [["Ritmo e métrica"], ["Harmonia"], ["Samba"]]],
  ["Estatística para leigos", 24, [["Inferência bayesiana"], ["Pré-registro"]]],
  ["Sono e atenção", 20, [["Cronotipos"], ["Cafeína"]]],
  ["Economia do cotidiano", 16, [["Poupança"], ["Preços"]]]
];

const topics: TopicAtlasRows["topics"] = [{ id: uuid(1), parentId: null, title: null, hue: null }];
const leaves: { id: string; dir: number[]; weight: number; spread: number }[] = [];
let next = 2;
const add = (parentId: string, title: string, hue: number) => {
  const id = uuid(next++);
  topics.push({ id, parentId, title, hue });
  return id;
};
library.forEach(([area, notes, children], areaIndex) => {
  const areaDir = direction();
  const areaId = add(uuid(1), area, areaIndex % 6);
  const share = notes / children.length;
  children.forEach(([title, below], childIndex) => {
    const dir = areaDir.map((v) => v + 0.6 * gauss());
    const id = add(areaId, title, (areaIndex + 1 + childIndex) % 6);
    if (!below) return void leaves.push({ id, dir, weight: share, spread: 0.25 + 0.9 * rnd() });
    leaves.push({ id, dir, weight: share * 0.3, spread: 0.3 + 0.8 * rnd() });
    below.forEach((sub, subIndex) =>
      leaves.push({
        id: add(id, sub, (areaIndex + 2 + childIndex + subIndex) % 6),
        dir: dir.map((v) => v + 0.35 * gauss()),
        weight: (share * 0.7) / below.length,
        spread: 0.2 + 0.9 * rnd()
      })
    );
  });
});

const notes: TopicAtlasRows["notes"] = [];
const rows: number[][] = [];
for (const leaf of leaves) {
  const count = Math.max(2, Math.round(leaf.weight * (0.7 + 0.6 * rnd())));
  for (let i = 0; i < count; i += 1) {
    const vector = leaf.dir.map((v) => v + leaf.spread * gauss());
    const norm = Math.hypot(...vector);
    rows.push(vector.map((v) => v / norm));
    const title = topics.find((topic) => topic.id === leaf.id)!.title!;
    notes.push({
      id: uuid(10_000 + notes.length),
      topicId: leaf.id,
      title: `${title}: nota ${i + 1}`,
      isNew: rnd() < 0.05
    });
  }
}
const read: TopicAtlasRows = {
  treeId: uuid(900),
  generation: 41,
  dimensions: dim,
  topics,
  notes,
  vectorIds: notes.map((note) => note.id),
  vectors: Float32Array.from(rows.flat())
};
const layout = computeAtlasLayout({
  topics: topics.map((topic) => ({ ...topic, title: topic.title ?? "" })),
  notes: notes.map((note) => ({ id: note.id, topicId: note.topicId })),
  dim,
  vectorIds: read.vectorIds,
  vectors: read.vectors
});
const atlas = assembleAtlas(read, layout)!;
const trim = (value: number) => Math.round(value * 1e4) / 1e4;
const out = {
  ...atlas,
  outline: atlas.outline.map(trim),
  topics: atlas.topics.map((topic) => ({
    ...topic,
    polygon: topic.polygon.map(trim),
    anchor: topic.anchor.map(trim),
    reach: trim(topic.reach)
  })),
  notes: atlas.notes.map((note) => ({ ...note, x: trim(note.x), y: trim(note.y) })),
  relief: {
    size: atlas.relief.size,
    heights: atlas.relief.heights.map((h) => Math.round(h * 1e3) / 1e3)
  }
};
const target = resolve(
  import.meta.dirname,
  "../../apps/desktop/src/renderer/workspace/destinations/map/atlas/__fixtures__/atlas-library.json"
);
writeFileSync(target, `${JSON.stringify(out)}\n`);
console.log(`${target}: ${atlas.topics.length} topics, ${atlas.notes.length} notes`);
