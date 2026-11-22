// One library as the bars see it: today's tree, the in-topic orders, today's full layout and its
// canonical layout file (bar 1).
import { createHash } from "node:crypto";

import { gosperCells, transform } from "./curve.js";
import { cachedOrder, layoutEdition, notesByTopic } from "./layout.js";
import type { Edition, InTopicOrder } from "./layout.js";
import { bisectionOrder, prng, randomOrder } from "./order.js";
import type { Snapshot } from "./snapshot.js";
import { TreeState, structureOf } from "./tree.js";
import type { Structure } from "./tree.js";

export const sha256 = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

export function vectorRows(snapshot: Snapshot): Map<string, number> {
  return new Map(snapshot.notes.map((n) => [n.id, n.vectorRow] as const));
}

export function bisectionOrderFor(snapshot: Snapshot, vectors: Float32Array): InTopicOrder {
  const rows = vectorRows(snapshot);
  return cachedOrder((_topicId, ids) =>
    bisectionOrder({
      ids,
      rows: ids.map((id) => rows.get(id) ?? -1),
      vectors,
      dim: snapshot.dimensions
    })
  );
}

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** A random in-topic order: each topic shuffled by its own stream (seed and topic id). */
export function randomOrderFor(seed: number): InTopicOrder {
  return (topicId, ids) => randomOrder(ids, prng((seed * 0x9e3779b1) ^ fnv1a(topicId)));
}

export interface Today {
  state: TreeState;
  structure: Structure;
  primaries: Map<string, string>;
  byTopic: Map<string, string[]>;
  unreachable: number;
  titles: Map<string, string | null>;
}

export function today(snapshot: Snapshot): Today {
  const state = TreeState.fromSnapshot(snapshot);
  const structure = structureOf(state);
  const primaries = state.primaries();
  const { byTopic, unreachable } = notesByTopic(primaries, structure, () => true);
  const titles = new Map(snapshot.topics.map((t) => [t.id, t.title] as const));
  return { state, structure, primaries, byTopic, unreachable, titles };
}

export function fullLayout(t: Today, order: InTopicOrder, reserveShare: number): Edition {
  return layoutEdition(t.structure, t.byTopic, order, reserveShare);
}

/** The canonical layout file: orientation, every note's cell (transformed), blocks, lands. */
export function layoutFile(
  edition: Edition,
  orientation: number,
  extra: Record<string, unknown>
): string {
  const curve = gosperCells(edition.cellNote.length);
  const cells = [...edition.noteCell.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([id, i]) => {
      const [q, r] = transform(curve[i * 2]!, curve[i * 2 + 1]!, orientation);
      return [id, i, q, r];
    });
  return JSON.stringify({
    orientation,
    cellCount: edition.cellNote.length,
    reserved: edition.reserved,
    blocks: edition.blocks.map((b) => [b.topicId, b.start, b.end]),
    cells,
    ...extra
  });
}

/** A copy of the snapshot with its row arrays shuffled (bar 1's row-order check). */
export function shuffledSnapshot(snapshot: Snapshot, seed: number): Snapshot {
  const next = prng(seed);
  const shuffle = <T>(list: readonly T[]): T[] => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  return {
    ...snapshot,
    topics: shuffle(snapshot.topics),
    placements: shuffle(snapshot.placements),
    notes: shuffle(snapshot.notes)
  };
}
