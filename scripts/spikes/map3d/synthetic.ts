// Synthetic vectors (§2.1) for notes without a stored vector in the active space, and planted trees for
// the tests and smoke runs. Deterministic: SHA-256 of ids seeds every vector.
//  - A topic's direction: its own seeded unit Gaussian vector mixed 1 : 0.5 with its parent's direction,
//    normalised (the root's is its own).
//  - A note's vector: its topic's direction and its own seeded vector mixed 0.7 : 0.3, normalised.
import { atlasLayoutConfig } from "./layout/config.js";
import { normalise } from "./layout/centroids.js";
import type { AtlasNoteInput, AtlasTopicInput } from "./layout/atlas.js";
import { compareIds, mulberry32, seededUnitVector } from "./layout/prng.js";

export function topicDirections(
  topics: readonly { id: string; parentId: string | null }[],
  dim: number
): Map<string, Float64Array> {
  const byId = new Map(topics.map((topic) => [topic.id, topic] as const));
  const out = new Map<string, Float64Array>();
  const { own, parent } = atlasLayoutConfig.syntheticTopicMix;
  const direction = (id: string): Float64Array => {
    const known = out.get(id);
    if (known) return known;
    const topic = byId.get(id);
    const self = seededUnitVector(`topic:${id}`, dim);
    let result: Float64Array;
    if (!topic || topic.parentId === null) {
      result = self;
    } else {
      const up = direction(topic.parentId);
      result = normalise(
        Float64Array.from(self, (value, d) => own * value + parent * (up[d] as number))
      );
    }
    out.set(id, result);
    return result;
  };
  for (const topic of [...topics].sort((a, b) => compareIds(a.id, b.id))) direction(topic.id);
  return out;
}

export function syntheticNoteVector(noteId: string, topicDirection: Float64Array): Float32Array {
  const { topic, own } = atlasLayoutConfig.syntheticNoteMix;
  const self = seededUnitVector(`note:${noteId}`, topicDirection.length);
  const mixed = normalise(
    Float64Array.from(self, (value, d) => topic * (topicDirection[d] as number) + own * value)
  );
  return Float32Array.from(mixed);
}

export interface PlantedLibrary {
  topics: AtlasTopicInput[];
  notes: AtlasNoteInput[];
  vectors: Map<string, Float32Array>;
  dim: number;
}

const hex = (n: number, width: number) => n.toString(16).padStart(width, "0");

/** A planted id that sorts by its parts (a UUID-shaped string). */
export function plantedId(kind: number, a: number, b = 0, c = 0): string {
  return `${hex(kind, 8)}-${hex(a, 4)}-${hex(b, 4)}-${hex(c, 4)}-000000000000`;
}

/**
 * A planted library: `areas` level-1 topics, each with `subtopics` children, each with `leaves` leaves
 * holding between `minNotes` and `maxNotes` notes (seeded), and synthetic vectors (§2.1's mix).
 */
export function plantedLibrary(options: {
  areas: number;
  subtopics: number;
  leaves: number;
  minNotes: number;
  maxNotes: number;
  dim: number;
  seed: number;
  rootNotes?: number;
}): PlantedLibrary {
  const rng = mulberry32(options.seed);
  const rootId = plantedId(1, 0);
  const topics: AtlasTopicInput[] = [{ id: rootId, parentId: null, title: "root" }];
  const notes: AtlasNoteInput[] = [];
  let noteCounter = 0;
  const addNotes = (topicId: string, count: number) => {
    for (let k = 0; k < count; k += 1) {
      noteCounter += 1;
      notes.push({ id: plantedId(9, noteCounter >> 16, noteCounter & 0xffff), topicId });
    }
  };
  addNotes(rootId, options.rootNotes ?? 0);
  for (let a = 0; a < options.areas; a += 1) {
    const areaId = plantedId(2, a);
    topics.push({ id: areaId, parentId: rootId, title: `Area ${a + 1}` });
    for (let s = 0; s < options.subtopics; s += 1) {
      const subId = plantedId(3, a, s);
      topics.push({ id: subId, parentId: areaId, title: `Subject ${a + 1}.${s + 1}` });
      for (let l = 0; l < options.leaves; l += 1) {
        const leafId = plantedId(4, a, s, l);
        topics.push({ id: leafId, parentId: subId, title: `Topic ${a + 1}.${s + 1}.${l + 1}` });
        const count =
          options.minNotes + Math.floor(rng() * (options.maxNotes - options.minNotes + 1));
        addNotes(leafId, count);
      }
    }
  }
  const directions = topicDirections(topics, options.dim);
  const vectors = new Map<string, Float32Array>();
  for (const note of notes)
    vectors.set(
      note.id,
      syntheticNoteVector(note.id, directions.get(note.topicId) as Float64Array)
    );
  return { topics, notes, vectors, dim: options.dim };
}
