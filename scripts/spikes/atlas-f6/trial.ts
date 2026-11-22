// Bar 2's trial: S0 rebuilt from the stored history, about 5 % of the notes held out as arrivals,
// the change-sets after the last rebuild replayed in four quarters ("four weeks"), each preceded by
// an arrival batch; the stored map updated in place at every step.
import { createHash } from "node:crypto";

import { gosperCells, hexDistance } from "./curve.js";
import { LiveMap } from "./layout.js";
import type { InTopicOrder } from "./layout.js";
import type { Snapshot, SnapshotEvent } from "./snapshot.js";
import { TreeState } from "./tree.js";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export interface Reconstruction {
  s0: TreeState;
  final: TreeState;
  laterEvents: SnapshotEvent[];
  revertMismatches: number;
  forwardMismatches: number;
  roundTrip: boolean;
}

function sameState(a: TreeState, b: TreeState): boolean {
  if (a.placements.size !== b.placements.size) return false;
  for (const [key, topic] of a.placements) if (b.placements.get(key) !== topic) return false;
  for (const [id, t] of a.topics) {
    const u = b.topics.get(id);
    if (!u || u.exists !== t.exists || u.live !== t.live || u.parentId !== t.parentId) return false;
    if (t.live && u.position !== t.position) return false;
  }
  return true;
}

export function reconstruct(snapshot: Snapshot): Reconstruction {
  const final = TreeState.fromSnapshot(snapshot);
  const laterEvents = snapshot.events
    .filter((e) => e.generation > snapshot.rebuildGeneration)
    .sort((a, b) => a.generation - b.generation || a.seq - b.seq);
  const s0 = final.clone();
  for (let i = laterEvents.length - 1; i >= 0; i -= 1) s0.revert(laterEvents[i]!);
  const revertMismatches = s0.mismatches;
  s0.mismatches = 0;
  const forward = s0.clone();
  for (const e of laterEvents) forward.apply(e);
  return {
    s0,
    final,
    laterEvents,
    revertMismatches,
    forwardMismatches: forward.mismatches,
    roundTrip: sameState(forward, final)
  };
}

export interface Arrivals {
  /** The groups taken, in order, each with its notes (by id). */
  groups: { groupId: string; notes: string[] }[];
  notes: number;
  target: number;
  cap: number;
}

/** H: source groups by sha256 of the group id, taken while within the cap, until the target. */
export function arrivals(snapshot: Snapshot, finalNotes: ReadonlySet<string>): Arrivals {
  const n = finalNotes.size;
  const target = Math.ceil(n / 21);
  const cap = Math.ceil((1.25 * n) / 21);
  const byGroup = new Map<string, string[]>();
  for (const note of snapshot.notes) {
    if (!finalNotes.has(note.id)) continue;
    const list = byGroup.get(note.groupId);
    if (list) list.push(note.id);
    else byGroup.set(note.groupId, [note.id]);
  }
  const ordered = [...byGroup.keys()]
    .map((groupId) => ({ groupId, key: sha256(groupId) }))
    .sort((a, b) => byId(a.key, b.key) || byId(a.groupId, b.groupId));
  const groups: Arrivals["groups"] = [];
  let total = 0;
  for (const { groupId } of ordered) {
    if (total >= target) break;
    const notes = byGroup.get(groupId)!.sort(byId);
    if (total + notes.length > cap) continue;
    groups.push({ groupId, notes });
    total += notes.length;
  }
  return { groups, notes: total, target, cap };
}

/** Splits `count` items into four consecutive runs by index. */
export function quarters(count: number): [number, number][] {
  return [0, 1, 2, 3].map((w) => [Math.floor((w * count) / 4), Math.floor(((w + 1) * count) / 4)]);
}

export interface StepRecord {
  kind: "arrivals" | "change-set";
  label: string;
  newEdition: boolean;
  placed: number;
  freed: number;
  unplaceable: number;
}

export interface TrialResult {
  reserveShare: number;
  rebuildGeneration: number;
  changeSets: number;
  events: number;
  revertMismatches: number;
  forwardMismatches: number;
  roundTrip: boolean;
  arrivals: {
    notes: number;
    groups: number;
    target: number;
    cap: number;
    baseNotes: number;
    growth: number;
  };
  edition0: { notes: number; cells: number; reserved: number };
  steps: StepRecord[];
  editions: number;
  editionSteps: string[];
  measured: number;
  within3: number;
  share: number;
  distance: { p50: number; p90: number; p95: number; p99: number; max: number; mean: number };
  /** The same share over the notes whose primary topic is the same at the start and the end. */
  sameTopic: { measured: number; share: number };
  endNotes: number;
}

function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
}

export function runTrial(
  snapshot: Snapshot,
  order: InTopicOrder,
  reserveShare: number
): TrialResult {
  const rec = reconstruct(snapshot);
  const finalPrimaries = rec.final.primaries();
  const h = arrivals(snapshot, new Set(finalPrimaries.keys()));
  const inH = new Set(h.groups.flatMap((g) => g.notes));
  const arrived = new Set<string>();
  const present = (id: string) => !inH.has(id) || arrived.has(id);
  const state = rec.s0.clone();
  const live = LiveMap.create(state, present, order, reserveShare);
  const cells0 = new Map(live.edition.noteCell);
  const topics0 = state.primaries();
  const edition0 = {
    notes: cells0.size,
    cells: live.edition.cellNote.length,
    reserved: live.edition.reserved
  };
  const changeSets = snapshot.changeSets
    .filter((c) => c.generation > snapshot.rebuildGeneration)
    .sort((a, b) => a.generation - b.generation);
  const eventsByGeneration = new Map<number, SnapshotEvent[]>();
  for (const e of rec.laterEvents) {
    const list = eventsByGeneration.get(e.generation);
    if (list) list.push(e);
    else eventsByGeneration.set(e.generation, [e]);
  }
  // Arrival batches: H's groups in four consecutive runs by cumulative count.
  const batches: string[][] = [[], [], [], []];
  let cumulative = 0;
  for (const g of h.groups) {
    const w = Math.min(3, Math.floor((4 * cumulative) / Math.max(1, h.notes)));
    batches[w]!.push(...g.notes);
    cumulative += g.notes.length;
  }
  const steps: StepRecord[] = [];
  const editionSteps: string[] = [];
  const record = (kind: StepRecord["kind"], label: string) => {
    const r = live.update(state, present);
    steps.push({ kind, label, ...r });
    if (r.newEdition) editionSteps.push(label);
  };
  const runs = quarters(changeSets.length);
  for (let w = 0; w < 4; w += 1) {
    for (const id of batches[w]!) arrived.add(id);
    record("arrivals", `week ${w + 1} arrivals (${batches[w]!.length})`);
    const [from, to] = runs[w]!;
    for (const cs of changeSets.slice(from, to)) {
      for (const e of eventsByGeneration.get(cs.generation) ?? []) state.apply(e);
      record("change-set", `week ${w + 1} generation ${cs.generation} ${cs.origin}`);
    }
  }
  const end = live.edition.noteCell;
  const maxCell = Math.max(...[...cells0.values(), ...end.values()].map((c) => c + 1), 1);
  const curve = gosperCells(maxCell);
  const distances: number[] = [];
  let sameMeasured = 0;
  let sameWithin = 0;
  const endPrimaries = state.primaries();
  for (const [noteId, c0] of cells0) {
    const c1 = end.get(noteId);
    if (c1 === undefined) continue;
    const d = hexDistance(curve[c0 * 2]!, curve[c0 * 2 + 1]!, curve[c1 * 2]!, curve[c1 * 2 + 1]!);
    distances.push(d);
    if (topics0.get(noteId) === endPrimaries.get(noteId)) {
      sameMeasured += 1;
      if (d <= 3) sameWithin += 1;
    }
  }
  const sorted = [...distances].sort((a, b) => a - b);
  const within3 = distances.filter((d) => d <= 3).length;
  return {
    reserveShare,
    rebuildGeneration: snapshot.rebuildGeneration,
    changeSets: changeSets.length,
    events: rec.laterEvents.length,
    revertMismatches: rec.revertMismatches,
    forwardMismatches: rec.forwardMismatches,
    roundTrip: rec.roundTrip,
    arrivals: {
      notes: h.notes,
      groups: h.groups.length,
      target: h.target,
      cap: h.cap,
      baseNotes: edition0.notes,
      growth: h.notes / Math.max(1, edition0.notes)
    },
    edition0,
    steps,
    editions: live.editions,
    editionSteps,
    measured: distances.length,
    within3,
    share: distances.length === 0 ? Number.NaN : within3 / distances.length,
    distance: {
      p50: quantile(sorted, 0.5),
      p90: quantile(sorted, 0.9),
      p95: quantile(sorted, 0.95),
      p99: quantile(sorted, 0.99),
      max: sorted.at(-1) ?? Number.NaN,
      mean: distances.reduce((a, b) => a + b, 0) / Math.max(1, distances.length)
    },
    sameTopic: { measured: sameMeasured, share: sameWithin / Math.max(1, sameMeasured) },
    endNotes: end.size
  };
}
