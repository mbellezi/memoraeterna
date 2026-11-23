// The input file of §2.1 (`input-<dataset>.bin`): a JSON header and a raw Float32 body. The Node
// instrument and the worktree's lens read the same file, and the same layout module computes the layout
// from it. Format: the ASCII line "map3d-input/1\n", a little-endian u32 header length, the header
// (UTF-8 JSON), zero padding to a multiple of 4, then `notes.length × dimensions` Float32 values, one
// unit-length row per note in the header's note order (id order).
//
// A note without a stored vector in the active space gets §2.1's synthetic vector (synthetic.ts); the
// header counts both kinds. Notes with no placement are not on the map: counted, never exported.
import { readFile, writeFile } from "node:fs/promises";

import type { AtlasNoteInput, AtlasTopicInput } from "./layout/atlas.js";
import { atlasLayoutConfig } from "./layout/config.js";
import type { VectorSource } from "./layout/centroids.js";
import { compareIds } from "./layout/prng.js";
import type { CloneRead } from "./sources.js";
import { syntheticNoteVector, topicDirections } from "./synthetic.js";

const magic = "map3d-input/1\n";

export interface InputTopic {
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  directNotes: number;
  subtreeNotes: number;
  newThisWeek: number;
}

export interface InputNote {
  id: string;
  topicId: string;
  title: string;
  createdAt: string;
  sourceId: string;
  sourceCreatedAt: string;
  synthetic: boolean;
}

export interface InputHeader {
  format: "map3d-input/1";
  layoutVersion: string;
  dataset: string;
  treeId: string;
  treeGeneration: number;
  spaceKey: string;
  spaceDimensions: number;
  /** The dimension of the body's rows. */
  dimensions: number;
  /** The reference "now" (§2.1): the latest placed note's creation time unless `--now` overrode it. */
  now: string;
  nowSource: string;
  weekStart: string;
  timeZone: string;
  counts: {
    liveTopics: number;
    placedNotes: number;
    unplacedNotes: number;
    storedVectors: number;
    syntheticVectors: number;
    staleVectors: number;
  };
  placedAfterBootstrap: { generation: number; noteIds: string[] }[];
  changeSets: CloneRead["changeSets"];
  topics: InputTopic[];
  notes: InputNote[];
}

export interface InputFile {
  header: InputHeader;
  vectors: Float32Array;
}

/** Builds the input file of a clone read (synthetic vectors filled in, counts derived). */
export function buildInput(read: CloneRead): InputFile {
  const stored = read.vectors.size;
  const dimensions = stored > 0 ? read.spaceDimensions : atlasLayoutConfig.syntheticDimensions;
  const topics = [...read.topics].sort((a, b) => compareIds(a.id, b.id));
  const notes = [...read.notes].sort((a, b) => compareIds(a.id, b.id));
  const parentOf = new Map(topics.map((topic) => [topic.id, topic.parentId] as const));
  const depthOf = (id: string): number => {
    let depth = 0;
    let current = parentOf.get(id) ?? null;
    while (current !== null) {
      depth += 1;
      current = parentOf.get(current) ?? null;
    }
    return depth;
  };
  const weekStart = Date.parse(read.weekStart);
  const direct = new Map<string, number>();
  const recent = new Map<string, number>();
  for (const note of notes) {
    direct.set(note.topicId, (direct.get(note.topicId) ?? 0) + 1);
    if (note.createdAt >= weekStart) recent.set(note.topicId, (recent.get(note.topicId) ?? 0) + 1);
  }
  const subtree = new Map<string, number>();
  const subtreeRecent = new Map<string, number>();
  for (const topic of topics) {
    let current: string | null = topic.id;
    while (current !== null) {
      subtree.set(current, (subtree.get(current) ?? 0) + (direct.get(topic.id) ?? 0));
      subtreeRecent.set(current, (subtreeRecent.get(current) ?? 0) + (recent.get(topic.id) ?? 0));
      current = parentOf.get(current) ?? null;
    }
  }
  const missing = notes.filter((note) => !read.vectors.has(note.id));
  const directions =
    missing.length > 0 ? topicDirections(topics, dimensions) : new Map<string, Float64Array>();
  const body = new Float32Array(notes.length * dimensions);
  notes.forEach((note, i) => {
    const vector =
      read.vectors.get(note.id) ??
      syntheticNoteVector(note.id, directions.get(note.topicId) as Float64Array);
    body.set(vector.subarray(0, dimensions), i * dimensions);
  });
  const header: InputHeader = {
    format: "map3d-input/1",
    layoutVersion: atlasLayoutConfig.version,
    dataset: read.dataset,
    treeId: read.treeId,
    treeGeneration: read.treeGeneration,
    spaceKey: read.spaceKey,
    spaceDimensions: read.spaceDimensions,
    dimensions,
    now: read.now,
    nowSource: read.nowSource,
    weekStart: read.weekStart,
    timeZone: read.timeZone,
    counts: {
      liveTopics: topics.length,
      placedNotes: notes.length,
      unplacedNotes: read.unplacedNotes,
      storedVectors: notes.length - missing.length,
      syntheticVectors: missing.length,
      staleVectors: read.vectorsStale
    },
    placedAfterBootstrap: read.placedAfterBootstrap,
    changeSets: read.changeSets,
    topics: topics.map((topic) => ({
      id: topic.id,
      parentId: topic.parentId,
      depth: depthOf(topic.id),
      title: topic.title,
      directNotes: direct.get(topic.id) ?? 0,
      subtreeNotes: subtree.get(topic.id) ?? 0,
      newThisWeek: subtreeRecent.get(topic.id) ?? 0
    })),
    notes: notes.map((note) => ({
      id: note.id,
      topicId: note.topicId,
      title: note.title,
      createdAt: new Date(note.createdAt).toISOString(),
      sourceId: note.sourceId,
      sourceCreatedAt: new Date(note.sourceCreatedAt).toISOString(),
      synthetic: !read.vectors.has(note.id)
    }))
  };
  return { header, vectors: body };
}

export function encodeInput(input: InputFile): Buffer {
  const headerBytes = Buffer.from(JSON.stringify(input.header), "utf8");
  const prefix = Buffer.from(magic, "ascii");
  const lengthBytes = Buffer.alloc(4);
  lengthBytes.writeUInt32LE(headerBytes.length, 0);
  const used = prefix.length + 4 + headerBytes.length;
  const padding = Buffer.alloc((4 - (used % 4)) % 4);
  const body = Buffer.from(
    input.vectors.buffer,
    input.vectors.byteOffset,
    input.vectors.byteLength
  );
  return Buffer.concat([prefix, lengthBytes, headerBytes, padding, body]);
}

export function decodeInput(bytes: Buffer): InputFile {
  if (bytes.subarray(0, magic.length).toString("ascii") !== magic)
    throw new Error("Not a map3d input file.");
  const headerLength = bytes.readUInt32LE(magic.length);
  const start = magic.length + 4;
  const header = JSON.parse(
    bytes.subarray(start, start + headerLength).toString("utf8")
  ) as InputHeader;
  const used = start + headerLength;
  const bodyStart = used + ((4 - (used % 4)) % 4);
  const expected = header.notes.length * header.dimensions;
  const vectors = new Float32Array(expected);
  new Uint8Array(vectors.buffer).set(bytes.subarray(bodyStart, bodyStart + expected * 4));
  return { header, vectors };
}

export async function writeInputFile(path: string, input: InputFile): Promise<number> {
  const started = performance.now();
  await writeFile(path, encodeInput(input));
  return performance.now() - started;
}

export async function readInputFile(path: string): Promise<InputFile> {
  return decodeInput(await readFile(path));
}

/** The layout module's rows and a vector source over the file's body (views, no copy). */
export function layoutRows(input: InputFile): {
  topics: AtlasTopicInput[];
  notes: AtlasNoteInput[];
  vectors: Map<string, Float32Array>;
  source: VectorSource;
} {
  const dim = input.header.dimensions;
  const vectors = new Map<string, Float32Array>();
  input.header.notes.forEach((note, i) =>
    vectors.set(note.id, input.vectors.subarray(i * dim, (i + 1) * dim))
  );
  return {
    topics: input.header.topics.map((topic) => ({
      id: topic.id,
      parentId: topic.parentId,
      title: topic.title
    })),
    notes: input.header.notes.map((note) => ({ id: note.id, topicId: note.topicId })),
    vectors,
    source: { dim, get: (id) => vectors.get(id) }
  };
}
