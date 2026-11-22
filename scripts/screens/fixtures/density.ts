/**
 * The branch graph's density fixtures (`density-10|100|1000`): synthetic notes with pt-BR and en
 * titles of 3 to 120 characters, 3 to 8 topics, relations with hubs. The 1,000 set is the one that
 * shows the 400-note truncation and the super-nodes: it holds all 1,000 notes and 2,000 relations,
 * and the surface truncates (the data never does, so the surface's "N of M" is read against `total`).
 *
 * Seeded: the same set on every machine and every run. Both languages describe the same notes
 * (the structure is drawn once per seed; only the words differ).
 */
import { createRandom, fixtureId, type FixtureLanguage, type Text } from "./lang";
import { drawKind, type RelationKind } from "./neighbours";
import { drawLength, noteTitle, type TitleLength } from "./titles";

export interface DensityTopic {
  id: string;
  name: string;
  /** The topic's place in the branch's colour order (0-based). */
  colourIndex: number;
}

export interface DensityNote {
  id: string;
  title: string;
  topicId: string;
  /** Relations the note takes part in. */
  degree: number;
}

export interface DensityRelation {
  id: string;
  from: string;
  to: string;
  kind: RelationKind;
  suggested: boolean;
}

export interface DensityFixture {
  variant: "density-10" | "density-100" | "density-1000";
  topics: DensityTopic[];
  notes: DensityNote[];
  relations: DensityRelation[];
  /** The notes with the most relations, most first: the super-nodes of the 1,000 set. */
  hubs: string[];
  /** Notes in the branch; the surface may draw fewer. */
  total: number;
}

export const densityVariantNames = ["density-10", "density-100", "density-1000"] as const;
export type DensityVariantName = (typeof densityVariantNames)[number];

const topicNames: readonly Text[] = [
  ["Prática de recuperação", "Retrieval practice"],
  ["Modelos da curva do esquecimento", "Forgetting-curve models"],
  ["Sono e consolidação", "Sleep and consolidation"],
  ["Repetição espaçada", "Spaced repetition"],
  ["Memória de trabalho", "Working memory"],
  ["Linguagem e memória", "Language and memory"],
  ["Procedimentos experimentais", "Experimental procedures"],
  ["Esquecimento adaptativo", "Adaptive forgetting"]
];

const shape: Record<DensityVariantName, { notes: number; topics: number; hubs: number }> = {
  "density-10": { notes: 10, topics: 3, hubs: 1 },
  "density-100": { notes: 100, topics: 5, hubs: 3 },
  "density-1000": { notes: 1000, topics: 8, hubs: 20 }
};

export function buildDensity(
  variant: DensityVariantName,
  language: FixtureLanguage
): DensityFixture {
  const { notes: noteCount, topics: topicCount, hubs: hubCount } = shape[variant];
  const random = createRandom(noteCount * 7919 + topicCount);
  // The title lengths are drawn first and per note, so they do not depend on the language.
  const lengths: TitleLength[] = Array.from({ length: noteCount }, (_, index) =>
    index % 10 === 0 ? "short" : index % 10 === 3 ? "long" : drawLength(random)
  );
  const titleSeed = random.int(1, 2_000_000_000);
  const titles = createRandom(titleSeed);
  const topics: DensityTopic[] = topicNames.slice(0, topicCount).map((name, index) => ({
    id: fixtureId(6000 + index),
    name: language === "pt-BR" ? name[0] : name[1],
    colourIndex: index
  }));
  const notes: DensityNote[] = lengths.map((length, index) => ({
    id: fixtureId(7000 + index),
    title: noteTitle(titles, language, length),
    topicId: topics[Math.floor(random.next() ** 1.4 * topicCount)]?.id ?? topics[0]!.id,
    degree: 0
  }));
  // Real libraries rarely repeat a title (round 6, G8): every title is its own, except ONE repeated
  // pair, so the number after a shared title ("Eco (2)") is seen once and not on every capture. A
  // title that came up again is drawn again, then told apart by a number of its own ("Eco 2").
  const taken = new Set<string>();
  notes.forEach((note, index) => {
    let title = note.title;
    for (let tries = 0; taken.has(title) && tries < 30; tries += 1)
      title = noteTitle(titles, language, lengths[index]!);
    for (let counter = 2; taken.has(title); counter += 1) title = `${note.title} ${counter}`;
    note.title = title;
    taken.add(title);
  });
  const first = Math.floor(noteCount * 0.3);
  const second = Math.floor(noteCount * 0.7);
  notes[second]!.title = notes[first]!.title;
  const hubs = notes.slice(0, hubCount);
  const seen = new Set<string>();
  const relations: DensityRelation[] = [];
  const wanted = noteCount * 2;
  for (let attempts = 0; relations.length < wanted && attempts < wanted * 20; attempts += 1) {
    const from = notes[random.int(0, noteCount - 1)]!;
    const to = random.next() < 0.4 ? random.pick(hubs) : notes[random.int(0, noteCount - 1)]!;
    const key = from.id < to.id ? `${from.id}|${to.id}` : `${to.id}|${from.id}`;
    if (from.id === to.id || seen.has(key)) continue;
    seen.add(key);
    from.degree += 1;
    to.degree += 1;
    relations.push({
      id: fixtureId(9000 + relations.length),
      from: from.id,
      to: to.id,
      kind: drawKind(random),
      suggested: random.next() < 0.15
    });
  }
  return {
    variant,
    topics,
    notes,
    relations,
    hubs: [...notes]
      .sort((a, b) => b.degree - a.degree || (a.id < b.id ? -1 : 1))
      .slice(0, hubCount)
      .map((note) => note.id),
    total: noteCount
  };
}
