import type { LivingForces, LivingLayoutInit } from "../../../../components/graph/living/contract";
import { branchConfig } from "./branch-config";

/**
 * The notes view of a branch as an elastic net (F7, the owner's request of 2026-12-10: pull a note
 * with the mouse, its neighbours swing after it, and it stays where it is left). The picture is a
 * designed layout: the notes gathered into their topics' discs (GATHERED space, `gatherNotes`), then
 * stretched to the frame's shape (`frameStretch`). The physics does not design it again; it runs
 * over the gathered places scaled to px at the fit (ELASTIC space, about a pixel a unit, the unit the
 * living physics was tuned in) with every relation at its drawn length and every note anchored at
 * home, so the picture as drawn is the net's rest.
 *
 * A note the person left in place is kept as a SHIFT from its gathered home, in units of the topic
 * layout (`unit`): a new frame size, a gather at another spacing or a model read again moves the
 * homes, and each pinned note keeps its shift from its own. Pure functions: no DOM, no timer.
 */

/** A pinned note's shift from its gathered home, in topic-layout units. */
export interface PinShift {
  dx: number;
  dy: number;
}

export type PinShifts = ReadonlyMap<string, PinShift>;

/** One elastic session's spaces: `scale` px (elastic units) to a gathered unit, `unit` gathered units to a topic-layout unit. */
export interface ElasticSpace {
  scale: number;
  unit: number;
}

/** A relation drawn between two notes, by id. */
export interface ElasticEdge {
  a: string;
  b: string;
  suggested: boolean;
}

/** Each note at its home plus its shift, in gathered space (`[x0, y0, x1, y1, …]`). */
export function displacedHomes(
  homes: ArrayLike<number>,
  ids: readonly string[],
  pins: PinShifts,
  unit: number
): Float32Array {
  const out = Float32Array.from(homes);
  if (pins.size === 0) return out;
  ids.forEach((id, index) => {
    const shift = pins.get(id);
    if (!shift) return;
    out[index * 2] = out[index * 2]! + shift.dx * unit;
    out[index * 2 + 1] = out[index * 2 + 1]! + shift.dy * unit;
  });
  return out;
}

/** The least distance between two of `points` (`[x, y, …]`), Infinity under two. */
function nearestApart(points: ArrayLike<number>): number {
  const count = Math.floor(points.length / 2);
  let least = Infinity;
  for (let i = 0; i < count; i += 1)
    for (let j = i + 1; j < count; j += 1)
      least = Math.min(
        least,
        Math.hypot(points[j * 2]! - points[i * 2]!, points[j * 2 + 1]! - points[i * 2 + 1]!)
      );
  return least;
}

/**
 * The elastic layout of the notes as they are drawn: seeded at their homes (z = 0), each relation
 * at its drawn length, the notes left in place pinned at their shifted places, at rest. The
 * collision stays under half the nearest two homes' distance, so a grab moves no note but the
 * pulled one and those the net hands it to.
 */
export function elasticInit(input: {
  ids: readonly string[];
  homes: ArrayLike<number>;
  edges: readonly ElasticEdge[];
  pins: PinShifts;
  space: ElasticSpace;
  forces?: LivingForces;
}): LivingLayoutInit {
  const { ids, homes, space } = input;
  const count = ids.length;
  const index = new Map(ids.map((id, position) => [id, position]));
  const seeds = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    seeds[i * 3] = homes[i * 2]! * space.scale;
    seeds[i * 3 + 1] = homes[i * 2 + 1]! * space.scale;
  }
  const pairs: number[] = [];
  const weights: number[] = [];
  const rest: number[] = [];
  for (const edge of input.edges) {
    const a = index.get(edge.a);
    const b = index.get(edge.b);
    if (a === undefined || b === undefined || a === b) continue;
    pairs.push(a, b);
    weights.push(edge.suggested ? 0.6 : 1);
    rest.push(Math.hypot(seeds[b * 3]! - seeds[a * 3]!, seeds[b * 3 + 1]! - seeds[a * 3 + 1]!));
  }
  const pins: number[] = [];
  ids.forEach((id, position) => {
    const shift = input.pins.get(id);
    if (!shift) return;
    pins.push(
      position,
      (homes[position * 2]! + shift.dx * space.unit) * space.scale,
      (homes[position * 2 + 1]! + shift.dy * space.unit) * space.scale,
      0
    );
  });
  const forces = input.forces ?? branchConfig.elastic.forces;
  const apart = nearestApart(Array.from(homes, (value) => value * space.scale));
  // `collide` is the radius each note keeps: two keep twice it between their centres.
  const collide = Math.max(0, Math.min(forces.collide, (apart * 0.9) / 2));
  return {
    dims: 2,
    count,
    seeds,
    cluster: new Int32Array(count).fill(-1),
    clusterArea: new Int32Array(0),
    edges: Uint32Array.from(pairs),
    weights: Float32Array.from(weights),
    restLengths: Float32Array.from(rest),
    pins: Float32Array.from(pins),
    forces: { ...forces, collide: Number.isFinite(collide) ? collide : forces.collide },
    start: "rest"
  };
}

/** An elastic-space point in gathered space, and back. */
export function toGathered(space: ElasticSpace, x: number, y: number): { x: number; y: number } {
  return { x: x / space.scale, y: y / space.scale };
}

export function toElastic(space: ElasticSpace, x: number, y: number): { x: number; y: number } {
  return { x: x * space.scale, y: y * space.scale };
}

/** The shifts of the pinned notes (`pinned`, indices) in an elastic frame (`count * 3` numbers). */
export function shiftsOf(input: {
  ids: readonly string[];
  positions: ArrayLike<number>;
  homes: ArrayLike<number>;
  pinned: ArrayLike<number>;
  space: ElasticSpace;
}): Map<string, PinShift> {
  const { ids, positions, homes, space } = input;
  const out = new Map<string, PinShift>();
  for (const at of Array.from(input.pinned)) {
    const id = ids[at];
    if (id === undefined) continue;
    out.set(id, {
      dx: (positions[at * 3]! / space.scale - homes[at * 2]!) / space.unit,
      dy: (positions[at * 3 + 1]! / space.scale - homes[at * 2 + 1]!) / space.unit
    });
  }
  return out;
}

/** A pointer sample: its time (ms) and place (elastic units). */
export interface PointerSample {
  t: number;
  x: number;
  y: number;
}

/**
 * The pointer's velocity at `now`, in elastic units per physics tick: its travel over the last
 * `windowMs` of its path. A pointer that has stood still for the whole window throws nothing.
 */
export function pointerVelocity(
  samples: readonly PointerSample[],
  now: number,
  windowMs: number = branchConfig.elastic.throwWindowMs,
  tickMs: number = branchConfig.elastic.tickMs
): { x: number; y: number } {
  const recent = samples.filter((sample) => now - sample.t <= windowMs);
  if (recent.length < 2) return { x: 0, y: 0 };
  const first = recent[0]!;
  const last = recent.at(-1)!;
  const span = Math.max(now - first.t, last.t - first.t);
  if (!(span > 0)) return { x: 0, y: 0 };
  return { x: ((last.x - first.x) / span) * tickMs, y: ((last.y - first.y) / span) * tickMs };
}

/** What the store needs of `localStorage`. */
export interface PinStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface StoredScope {
  key: string;
  pins: Record<string, [number, number]>;
}

const shiftOk = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  Math.abs(value) <= branchConfig.elastic.storage.maxShift;

/** Every branch's pins in the stored value, newest first, each entry checked; anything else is none. */
function storedScopes(storage: PinStorage | null): StoredScope[] {
  if (!storage) return [];
  let parsed: unknown;
  try {
    const raw = storage.getItem(branchConfig.elastic.storage.key);
    parsed = raw === null ? null : JSON.parse(raw);
  } catch {
    return [];
  }
  const scopes = (parsed as { scopes?: unknown } | null)?.scopes;
  if (!Array.isArray(scopes)) return [];
  const out: StoredScope[] = [];
  const seen = new Set<string>();
  for (const entry of scopes as unknown[]) {
    if (out.length >= branchConfig.elastic.storage.scopes) break;
    const { key, pins } = (entry ?? {}) as { key?: unknown; pins?: unknown };
    if (typeof key !== "string" || key === "" || seen.has(key)) continue;
    if (typeof pins !== "object" || pins === null || Array.isArray(pins)) continue;
    const kept: Record<string, [number, number]> = {};
    let notes = 0;
    for (const [id, shift] of Object.entries(pins)) {
      if (notes >= branchConfig.elastic.storage.notes) break;
      if (id === "" || !Array.isArray(shift) || shift.length !== 2) continue;
      const [dx, dy] = shift as unknown[];
      if (!shiftOk(dx) || !shiftOk(dy)) continue;
      kept[id] = [dx, dy];
      notes += 1;
    }
    seen.add(key);
    out.push({ key, pins: kept });
  }
  return out;
}

/**
 * The notes left in place on one branch (`scope`, `branchCarryKey`) at the last opening. Pins are
 * presentation state (`rules/frontend.md`, Visualizations): a store that cannot be read gives none.
 */
export function readBranchPins(storage: PinStorage | null, scope: string): Map<string, PinShift> {
  const found = storedScopes(storage).find((entry) => entry.key === scope);
  return new Map(
    Object.entries(found?.pins ?? {}).map(([id, [dx, dy]]) => [id, { dx, dy }] as const)
  );
}

/**
 * Keeps one branch's pins, newest branch first, within the store's bounds (the oldest branches and
 * the most notes beyond the bound are dropped); a branch with none is forgotten. A store that cannot
 * be written keeps nothing and says nothing: the pins still hold for this session.
 */
export function writeBranchPins(storage: PinStorage | null, scope: string, pins: PinShifts): void {
  if (!storage) return;
  const { scopes, notes, maxShift } = branchConfig.elastic.storage;
  const clamp = (value: number) => Math.max(-maxShift, Math.min(maxShift, value));
  const own: Record<string, [number, number]> = {};
  for (const [id, shift] of [...pins].slice(0, notes))
    if (Number.isFinite(shift.dx) && Number.isFinite(shift.dy))
      own[id] = [clamp(shift.dx), clamp(shift.dy)];
  const rest = storedScopes(storage).filter((entry) => entry.key !== scope);
  const next = Object.keys(own).length > 0 ? [{ key: scope, pins: own }, ...rest] : rest;
  try {
    storage.setItem(
      branchConfig.elastic.storage.key,
      JSON.stringify({ scopes: next.slice(0, scopes) })
    );
  } catch {
    // A full or refused store keeps nothing; the pins hold for this session.
  }
}

/** The window's `localStorage`, or none where it cannot be reached. */
export function branchPinStorage(): PinStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
