// The data a library's bars need, read once from a scratch clone (export.ts) and written next to it:
// `<dir>/<name>.json` (topics, placements, notes, history) and `<dir>/<name>.f32` (unit vectors).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface SnapshotTopic {
  id: string;
  parentId: string | null;
  position: number;
  role: "root" | "topic";
  title: string | null;
  retired: boolean;
}

/** A note's placement at one rank (0 = primary). */
export interface SnapshotPlacement {
  noteId: string;
  rank: number;
  topicId: string;
}

export interface SnapshotNote {
  id: string;
  /** The source item the note was created from (the arrival group of bar 2). */
  groupId: string;
  /** Row in the `.f32` matrix, or -1 when the note has no vector in the tree's space. */
  vectorRow: number;
}

/** A structure event of an applied change-set (note items and topic structure only). */
export interface SnapshotEvent {
  generation: number;
  seq: number;
  op: string;
  topicId: string | null;
  itemId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface SnapshotChangeSet {
  generation: number;
  origin: string;
}

export interface Snapshot {
  name: string;
  treeId: string;
  treeGeneration: number;
  spaceKey: string;
  dimensions: number;
  /** The generation of the last applied rebuild (or the build when none): S0 is the tree after it. */
  rebuildGeneration: number;
  topics: SnapshotTopic[];
  placements: SnapshotPlacement[];
  notes: SnapshotNote[];
  changeSets: SnapshotChangeSet[];
  events: SnapshotEvent[];
}

export interface LoadedSnapshot {
  snapshot: Snapshot;
  vectors: Float32Array;
}

export async function writeSnapshot(dir: string, loaded: LoadedSnapshot): Promise<void> {
  const { snapshot, vectors } = loaded;
  await writeFile(join(dir, `${snapshot.name}.json`), JSON.stringify(snapshot));
  await writeFile(
    join(dir, `${snapshot.name}.f32`),
    new Uint8Array(vectors.buffer, vectors.byteOffset, vectors.byteLength)
  );
}

export async function readSnapshot(dir: string, name: string): Promise<LoadedSnapshot> {
  const snapshot = JSON.parse(await readFile(join(dir, `${name}.json`), "utf8")) as Snapshot;
  const bytes = await readFile(join(dir, `${name}.f32`));
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return { snapshot, vectors: new Float32Array(copy.buffer) };
}
