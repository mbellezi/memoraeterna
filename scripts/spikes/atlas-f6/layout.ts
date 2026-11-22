// The Atlas layout (gate, "The layout under test"): an edition is the full tree-order layout on the
// Gosper curve, with optional reserved cells at each topic's end; an update keeps every note that
// still qualifies on its cell and puts the rest on free cells of their topic's block, or makes a
// new edition when none is free.
import { structureOf } from "./tree.js";
import type { Structure, TreeState } from "./tree.js";

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Orders one topic's own notes (the in-topic order). */
export type InTopicOrder = (topicId: string, ids: readonly string[]) => string[];

export interface Block {
  topicId: string;
  start: number;
  end: number;
}

export interface Edition {
  /** Curve index → note id, or null for a free (reserved or freed) cell. */
  cellNote: (string | null)[];
  noteCell: Map<string, number>;
  /** Curve index → index into `blocks`, or -1 (never: every cell belongs to a block). */
  blockOfCell: Int32Array;
  blocks: Block[];
  blockByTopic: Map<string, number>;
  /** Each block topic's area when the edition was made. */
  blockArea: Map<string, string | null>;
  reserved: number;
}

/** The notes of each live, reachable topic, among `present` notes. */
export function notesByTopic(
  primaries: ReadonlyMap<string, string>,
  structure: Structure,
  present: (noteId: string) => boolean
): { byTopic: Map<string, string[]>; unreachable: number } {
  const byTopic = new Map<string, string[]>();
  let unreachable = 0;
  for (const [noteId, topicId] of primaries) {
    if (!present(noteId)) continue;
    if (!structure.index.has(topicId)) {
      unreachable += 1;
      continue;
    }
    const list = byTopic.get(topicId);
    if (list) list.push(noteId);
    else byTopic.set(topicId, [noteId]);
  }
  for (const [, list] of byTopic) list.sort(byId);
  return { byTopic, unreachable };
}

/** Largest-remainder apportionment of `total` cells over weights; ties by position in the list. */
export function apportion(weights: readonly number[], total: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0 || total === 0) return weights.map(() => 0);
  const quotas = weights.map((w) => (total * w) / sum);
  const out = quotas.map((q) => Math.floor(q));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = quotas
    .map((q, i) => ({ i, frac: q - Math.floor(q) }))
    .filter((entry) => weights[entry.i]! > 0)
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const entry of order) {
    if (left <= 0) break;
    out[entry.i]! += 1;
    left -= 1;
  }
  return out;
}

/** A full layout of the present notes of `structure` (an edition). */
export function layoutEdition(
  structure: Structure,
  byTopic: ReadonlyMap<string, readonly string[]>,
  order: InTopicOrder,
  reserveShare: number
): Edition {
  const topicsWithNotes = structure.order.filter((id) => (byTopic.get(id)?.length ?? 0) > 0);
  const notesTotal = topicsWithNotes.reduce((sum, id) => sum + byTopic.get(id)!.length, 0);
  const reserve = Math.floor(reserveShare * notesTotal);
  const shares = apportion(
    topicsWithNotes.map((id) => byTopic.get(id)!.length),
    reserve
  );
  const reserveOf = new Map(topicsWithNotes.map((id, i) => [id, shares[i]!] as const));
  const cellNote: (string | null)[] = [];
  const noteCell = new Map<string, number>();
  const blocks: Block[] = [];
  const blockByTopic = new Map<string, number>();
  const blockArea = new Map<string, string | null>();
  const blockIds: number[] = [];
  for (const topicId of structure.order) {
    const own = byTopic.get(topicId);
    if (!own || own.length === 0) continue;
    const start = cellNote.length;
    const ordered = order(topicId, own);
    for (const noteId of ordered) {
      noteCell.set(noteId, cellNote.length);
      cellNote.push(noteId);
    }
    for (let k = 0; k < (reserveOf.get(topicId) ?? 0); k += 1) cellNote.push(null);
    const b = blocks.length;
    blocks.push({ topicId, start, end: cellNote.length });
    blockByTopic.set(topicId, b);
    blockArea.set(topicId, structure.area.get(topicId) ?? null);
    for (let c = start; c < cellNote.length; c += 1) blockIds.push(b);
  }
  return {
    cellNote,
    noteCell,
    blockOfCell: Int32Array.from(blockIds),
    blocks,
    blockByTopic,
    blockArea,
    reserved: reserve
  };
}

/** Caches an in-topic order by topic and member set (the order depends only on those). */
export function cachedOrder(base: InTopicOrder): InTopicOrder {
  const cache = new Map<string, string[]>();
  return (topicId, ids) => {
    const key = `${topicId}|${[...ids].sort(byId).join(",")}`;
    let hit = cache.get(key);
    if (!hit) {
      hit = base(topicId, ids);
      cache.set(key, hit);
    }
    return hit;
  };
}

export interface StepResult {
  newEdition: boolean;
  placed: number;
  freed: number;
  /** Notes with no free cell in their topic's or an ancestor's block (any one makes a new edition). */
  unplaceable: number;
}

/**
 * A stored map that follows the library: `update` applies the current state in place, or makes a
 * new edition when a note has no free cell in its topic's block or an ancestor's.
 */
export class LiveMap {
  edition: Edition;
  editions = 0;
  readonly reserveShare: number;
  private readonly order: InTopicOrder;

  constructor(edition: Edition, order: InTopicOrder, reserveShare: number) {
    this.edition = edition;
    this.order = order;
    this.reserveShare = reserveShare;
  }

  static create(
    state: TreeState,
    present: (noteId: string) => boolean,
    order: InTopicOrder,
    reserveShare: number
  ): LiveMap {
    const structure = structureOf(state);
    const { byTopic } = notesByTopic(state.primaries(), structure, present);
    return new LiveMap(layoutEdition(structure, byTopic, order, reserveShare), order, reserveShare);
  }

  update(state: TreeState, present: (noteId: string) => boolean): StepResult {
    const structure = structureOf(state);
    const primaries = state.primaries();
    const { byTopic } = notesByTopic(primaries, structure, present);
    const current = new Map<string, string>();
    for (const [topicId, ids] of byTopic) for (const id of ids) current.set(id, topicId);
    const e = this.edition;
    // A block qualifies for a note when its topic is live, the note's topic or an ancestor of it,
    // and still in the area it had when the edition was made.
    const blockUsable = (topicId: string) =>
      structure.index.has(topicId) &&
      e.blockByTopic.has(topicId) &&
      (e.blockArea.get(topicId) ?? null) === (structure.area.get(topicId) ?? null);
    const chain = (topicId: string): string[] => {
      const out: string[] = [];
      let at: string | null | undefined = topicId;
      while (at !== null && at !== undefined) {
        if (at === structure.rootId && out.length > 0) break;
        out.push(at);
        at = structure.parent.get(at);
      }
      return out;
    };
    let freed = 0;
    const toPlace: string[] = [];
    for (const [noteId, cell] of [...e.noteCell]) {
      const topicId = current.get(noteId);
      const blockTopic = e.blocks[e.blockOfCell[cell]!]!.topicId;
      if (topicId !== undefined && blockUsable(blockTopic) && chain(topicId).includes(blockTopic))
        continue;
      e.noteCell.delete(noteId);
      e.cellNote[cell] = null;
      freed += 1;
      if (topicId !== undefined) toPlace.push(noteId);
    }
    const queued = new Set(toPlace);
    for (const noteId of current.keys())
      if (!e.noteCell.has(noteId) && !queued.has(noteId)) toPlace.push(noteId);
    toPlace.sort((a, b) => {
      const ta = structure.index.get(current.get(a)!)!;
      const tb = structure.index.get(current.get(b)!)!;
      return ta - tb || byId(a, b);
    });
    // Every note is tried (the edition is replaced anyway when one has no cell), so the step
    // reports how many could not be placed in place.
    let unplaceable = 0;
    for (const noteId of toPlace) {
      let cell = -1;
      for (const topicId of chain(current.get(noteId)!)) {
        if (!blockUsable(topicId)) continue;
        const block = e.blocks[e.blockByTopic.get(topicId)!]!;
        for (let c = block.start; c < block.end; c += 1)
          if (e.cellNote[c] === null) {
            cell = c;
            break;
          }
        if (cell >= 0) break;
      }
      if (cell < 0) {
        unplaceable += 1;
        continue;
      }
      e.cellNote[cell] = noteId;
      e.noteCell.set(noteId, cell);
    }
    if (unplaceable > 0) {
      this.edition = layoutEdition(structure, byTopic, this.order, this.reserveShare);
      this.editions += 1;
      return { newEdition: true, placed: toPlace.length, freed, unplaceable };
    }
    return { newEdition: false, placed: toPlace.length, freed, unplaceable: 0 };
  }
}
