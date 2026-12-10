import { tableMeasure, type MeasureText, type VizFont } from "../../viz/font-metrics";
import { livingSceneConfig as config } from "./scene-config";

/**
 * The living graph's names: which are shown and where, and how each fades. One collision space holds
 * every name (areas, topics, notes and the chosen note's ring): no two boxes ever overlap, in any
 * frame. The level of detail decides WHICH names are eligible (each frame's candidates arrive marked);
 * an eligible name is placed whole, never at a partial strength. Placement is one greedy pass in rank
 * order (the forced first: the chosen note and its neighbours), with hysteresis: a shown name ranks
 * `hysteresis` times higher, so it keeps its place unless something clearly more important needs
 * the room. A name that loses its place or its eligibility fades out from where it stands and keeps
 * its box reserved while it does; if a stronger name needs that room, it is dropped at once.
 */

export const LabelKind = { Note: 0, Cluster: 1, Area: 2 } as const;
export type LabelKind = (typeof LabelKind)[keyof typeof LabelKind];

export interface LabelCandidate {
  /** Stable across frames: the fader's index. */
  key: number;
  kind: LabelKind;
  /** The anchor (a dot's centre, a topic's or area's middle), CSS px. */
  x: number;
  y: number;
  /** The dot's radius; 0 for a name that stands on its anchor. */
  r: number;
  width: number;
  height: number;
  /** Larger first (the rank among names of every kind); never negative. */
  priority: number;
  /** The level of detail gives it a place this frame; a shown name that is not only fades out. */
  eligible: boolean;
  /** The box's scale over its measured size (a name a little larger as it nears, or as an area grows). */
  scale: number;
  /** 2 the note in focus, 1 a name that must show, 0 by rank. */
  forced: number;
  /** The slot it stood in last frame while it was shown, or -1. */
  slot: number;
  /** It is on screen now (fading in, whole or fading out). */
  shown: boolean;
  /**
   * The direction (screen, unit or zero) its name should stand toward from its dot: a chosen
   * note's neighbour names itself on the side away from its relation. Zero tries the usual order.
   */
  ax?: number;
  ay?: number;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Where a name may stand around its dot, in the order they are tried: below, right, above, left. */
export const noteSlots = 4;
/** With a direction to keep to, the diagonals too: below-right, above-right, above-left, below-left. */
export const directedSlots = 8;
/** Each slot's direction from the dot (screen, y down). */
const slotDirection: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
  [Math.SQRT1_2, Math.SQRT1_2],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [-Math.SQRT1_2, -Math.SQRT1_2],
  [-Math.SQRT1_2, Math.SQRT1_2]
];

/**
 * The slots a name tries, in order: its current one first (hysteresis); with a direction, the slots
 * facing it, best first, never one that faces back toward the relation; else the usual four.
 */
export function slotOrder(candidate: LabelCandidate, current: number, out: number[]): number[] {
  out.length = 0;
  const ax = candidate.ax ?? 0;
  const ay = candidate.ay ?? 0;
  if (candidate.kind !== LabelKind.Note || candidate.r <= 0) {
    out.push(0);
    return out;
  }
  if (ax === 0 && ay === 0) {
    const first = current >= 0 && current < noteSlots ? current : 0;
    for (let k = 0; k < noteSlots; k += 1) out.push((first + k) % noteSlots);
    return out;
  }
  const scored: [number, number][] = [];
  for (let slot = 0; slot < directedSlots; slot += 1) {
    const [dx, dy] = slotDirection[slot]!;
    const facing = dx * ax + dy * ay;
    if (facing < -0.25) continue;
    scored.push([slot, facing + (slot === current ? 0.35 : 0) - (slot >= noteSlots ? 0.05 : 0)]);
  }
  scored.sort((p, q) => q[1] - p[1] || p[0] - q[0]);
  for (const [slot] of scored) out.push(slot);
  return out;
}

export function slotBox(candidate: LabelCandidate, slot: number, out: Box): Box {
  const { x, y, r } = candidate;
  const width = candidate.width * candidate.scale;
  const height = candidate.height * candidate.scale;
  const gap = config.labels.gap;
  const diagonal = (r + gap) * Math.SQRT1_2 + 1;
  if (candidate.kind !== LabelKind.Note || r <= 0) {
    out.x0 = x - width / 2;
    out.y0 = y - height / 2;
  } else if (slot === 4) {
    out.x0 = x + diagonal;
    out.y0 = y + diagonal - height * 0.2;
  } else if (slot === 5) {
    out.x0 = x + diagonal;
    out.y0 = y - diagonal - height * 0.8;
  } else if (slot === 6) {
    out.x0 = x - diagonal - width;
    out.y0 = y - diagonal - height * 0.8;
  } else if (slot === 7) {
    out.x0 = x - diagonal - width;
    out.y0 = y + diagonal - height * 0.2;
  } else if (slot === 0) {
    out.x0 = x - width / 2;
    out.y0 = y + r + gap;
  } else if (slot === 1) {
    out.x0 = x + r + gap + 1;
    out.y0 = y - height / 2;
  } else if (slot === 2) {
    out.x0 = x - width / 2;
    out.y0 = y - r - gap - height;
  } else {
    out.x0 = x - r - gap - 1 - width;
    out.y0 = y - height / 2;
  }
  out.x1 = out.x0 + width;
  out.y1 = out.y0 + height;
  return out;
}

export function boxesOverlap(a: Box, b: Box, padding = 0): boolean {
  return (
    a.x0 < b.x1 + padding && b.x0 < a.x1 + padding && a.y0 < b.y1 + padding && b.y0 < a.y1 + padding
  );
}

/** A uniform grid of placed boxes: a box is checked only against those in the cells it covers. */
export class BoxGrid {
  private cells = new Map<number, Box[]>();
  private readonly pool: Box[] = [];
  private used = 0;
  constructor(private readonly cell = config.labels.cell) {}

  clear() {
    for (const list of this.cells.values()) list.length = 0;
    this.used = 0;
  }

  private range(box: Box, padding: number) {
    const c = this.cell;
    return [
      Math.floor((box.x0 - padding) / c),
      Math.floor((box.y0 - padding) / c),
      Math.floor((box.x1 + padding) / c),
      Math.floor((box.y1 + padding) / c)
    ] as const;
  }

  collides(box: Box, padding: number): boolean {
    const [cx0, cy0, cx1, cy1] = this.range(box, padding);
    for (let cy = cy0; cy <= cy1; cy += 1)
      for (let cx = cx0; cx <= cx1; cx += 1) {
        const list = this.cells.get(cy * 4096 + cx);
        if (!list) continue;
        for (const other of list) if (boxesOverlap(box, other, padding)) return true;
      }
    return false;
  }

  add(box: Box) {
    const stored = this.pool[this.used] ?? (this.pool[this.used] = { x0: 0, y0: 0, x1: 0, y1: 0 });
    this.used += 1;
    stored.x0 = box.x0;
    stored.y0 = box.y0;
    stored.x1 = box.x1;
    stored.y1 = box.y1;
    const [cx0, cy0, cx1, cy1] = this.range(stored, 0);
    for (let cy = cy0; cy <= cy1; cy += 1)
      for (let cx = cx0; cx <= cx1; cx += 1) {
        const key = cy * 4096 + cx;
        let list = this.cells.get(key);
        if (!list) this.cells.set(key, (list = []));
        list.push(stored);
      }
  }
}

/** What a frame does with each name. */
export const LabelState = {
  /** Not on screen and not placed: nothing to draw. */
  Absent: 0,
  /** Placed: fades in (or stays whole) in `slot`. */
  Placed: 1,
  /** Losing its place: fades out in `slot`, its box still reserved. */
  Leaving: 2,
  /** Was on screen, but a stronger name needs its room: gone at once. */
  Dropped: 3
} as const;
export type LabelState = (typeof LabelState)[keyof typeof LabelState];

export interface Placement {
  /** Per candidate (by position in the list): the slot it stands in, or -1. */
  slot: Int8Array;
  state: Uint8Array;
}

const scratch: Box = { x0: 0, y0: 0, x1: 0, y1: 0 };

function order(candidates: readonly LabelCandidate[], count: number): Int32Array {
  const hysteresis = config.labels.hysteresis;
  const rank = (c: LabelCandidate) => c.priority * (c.shown ? hysteresis : 1);
  const indices = new Int32Array(count);
  for (let i = 0; i < count; i += 1) indices[i] = i;
  return indices.sort((ia, ib) => {
    const a = candidates[ia]!;
    const b = candidates[ib]!;
    return b.forced - a.forced || rank(b) - rank(a) || a.key - b.key;
  });
}

/**
 * Places the names: deterministic for the same input; no two boxes that will be drawn (placed or
 * leaving) overlap (with the padding), none leaves the viewport, none covers an obstacle (the chosen
 * note's ring). A shown name that cannot keep a box is `Dropped`, never drawn under another.
 */
export function placeLabels(
  candidates: readonly LabelCandidate[],
  count: number,
  viewport: { width: number; height: number },
  obstacles: readonly Box[],
  grid: BoxGrid,
  out: Placement,
  /** The most notes named by rank (the forced ones always are): a screen is never carpeted in words. */
  budget = Infinity,
  /** Space kept between two names, px. */
  padding: number = config.labels.padding,
  /**
   * Room names keep clear of when they can (the emphasised lines' near ends, their glyphs): a name
   * stands on one only if it is the chosen note's and no other place is left.
   */
  soft: readonly Box[] = [],
  softGrid: BoxGrid = new BoxGrid()
): Placement {
  grid.clear();
  for (const obstacle of obstacles) grid.add(obstacle);
  softGrid.clear();
  for (const obstacle of soft) softGrid.add(obstacle);
  if (out.slot.length < count) {
    const size = Math.max(count, out.slot.length * 2);
    out.slot = new Int8Array(size);
    out.state = new Uint8Array(size);
  }
  out.slot.fill(-1, 0, count);
  out.state.fill(LabelState.Absent, 0, count);
  const sorted = order(candidates, count);
  const fits = (box: Box) =>
    box.x0 >= 0 && box.y0 >= 0 && box.x1 <= viewport.width && box.y1 <= viewport.height;
  const free = (box: Box) => fits(box) && !grid.collides(box, padding);
  const clear = (box: Box) => !softGrid.collides(box, 1);
  const tried: number[] = [];
  for (const index of sorted) {
    const candidate = candidates[index]!;
    const ranked = candidate.kind === LabelKind.Note && candidate.forced === 0;
    const wanted = candidate.forced > 0 || (candidate.eligible && (!ranked || budget > 0));
    const slots = candidate.kind === LabelKind.Note && candidate.r > 0 ? directedSlots : 1;
    const current =
      candidate.shown && candidate.slot >= 0 && candidate.slot < slots ? candidate.slot : -1;
    if (wanted) {
      slotOrder(candidate, current, tried);
      // Clear of the soft room first; the chosen note's name, if nothing else is left, on it.
      for (let pass = 0; pass < (candidate.forced === 2 ? 2 : 1); pass += 1) {
        for (const slot of tried) {
          slotBox(candidate, slot, scratch);
          if (!free(scratch) || (pass === 0 && !clear(scratch))) continue;
          grid.add(scratch);
          out.slot[index] = slot;
          out.state[index] = LabelState.Placed;
          if (ranked) budget -= 1;
          break;
        }
        if (out.state[index] === LabelState.Placed) break;
      }
      if (out.state[index] === LabelState.Placed || !candidate.shown) continue;
    } else if (!candidate.shown) continue;
    // Shown, without a place now: it fades out where it stands if that room is still free.
    if (current >= 0 && free(slotBox(candidate, current, scratch))) {
      grid.add(scratch);
      out.slot[index] = current;
      out.state[index] = LabelState.Leaving;
    } else out.state[index] = LabelState.Dropped;
  }
  return out;
}

/**
 * Each name's fade, by key: toward 1 while placed, toward 0 otherwise, at the configured pace,
 * and the slot it stands in.
 */
export class LabelFader {
  alpha: Float32Array;
  slot: Int8Array;
  constructor(size: number) {
    this.alpha = new Float32Array(size);
    this.slot = new Int8Array(size).fill(-1);
  }
  /** Takes `key` off at once (a stronger name needs its room, or it left the view). */
  drop(key: number) {
    this.alpha[key] = 0;
    this.slot[key] = -1;
  }
  /** Moves `key` toward shown or hidden over `elapsed` ms; returns whether it still moves. */
  step(key: number, placedSlot: number, elapsed: number, instant: boolean): boolean {
    const rate = instant ? 1 : elapsed / config.labels.fade;
    const target = placedSlot >= 0 ? 1 : 0;
    if (placedSlot >= 0) this.slot[key] = placedSlot;
    const now = this.alpha[key]!;
    // Whole (or gone) and staying so: nothing moves (it never steps back off its target).
    if (now === target) return false;
    const next = target > now ? Math.min(1, now + rate) : Math.max(0, now - rate);
    this.alpha[key] = next;
    if (next === 0) this.slot[key] = -1;
    return next !== target;
  }
}

export interface FittedLabel {
  lines: string[];
  width: number;
}

const ellipsis = "…";

/**
 * The text cut to `maxWidth` in at most `maxLines` lines, at a word where it can be, with "…" when
 * something was left out. Measured with the committed table (`viz/font-metrics.ts`).
 */
export function fitLabel(
  text: string,
  font: VizFont,
  maxWidth: number,
  maxLines: number,
  measure: MeasureText = tableMeasure
): FittedLabel {
  const words = text.trim().split(/\s+/u).filter(Boolean);
  const lines: string[] = [];
  let index = 0;
  while (index < words.length && lines.length < maxLines) {
    let line = words[index]!;
    index += 1;
    while (index < words.length && measure(`${line} ${words[index]}`, font) <= maxWidth) {
      line = `${line} ${words[index]}`;
      index += 1;
    }
    lines.push(line);
  }
  const cut = index < words.length;
  const last = lines.length - 1;
  if (last >= 0 && (cut || measure(lines[last]!, font) > maxWidth)) {
    let line = lines[last]!;
    while (line.length > 1 && measure(`${line}${ellipsis}`, font) > maxWidth) {
      const space = line.lastIndexOf(" ");
      line =
        space > 0 && measure(line.slice(0, space) + ellipsis, font) <= maxWidth
          ? line.slice(0, space)
          : line.slice(0, -1);
    }
    lines[last] = `${line.replace(/[\s,;:.\-–—]+$/u, "")}${ellipsis}`;
  }
  // A long word on an earlier line is cut too.
  for (let i = 0; i < last; i += 1) {
    let line = lines[i]!;
    if (measure(line, font) <= maxWidth) continue;
    while (line.length > 1 && measure(`${line}${ellipsis}`, font) > maxWidth)
      line = line.slice(0, -1);
    lines[i] = `${line}${ellipsis}`;
  }
  const width = lines.reduce((widest, line) => Math.max(widest, measure(line, font)), 0);
  return { lines, width };
}
