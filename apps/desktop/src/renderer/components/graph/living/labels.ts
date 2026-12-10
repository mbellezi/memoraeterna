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
  /**
   * With a direction, the slots facing back toward it are tried too, last (a spotlight's name:
   * turned away from its crowded neighbours when it can, named anyway when it cannot).
   */
  anyway?: boolean;
  /** A ramo's name on the plane: the box of its dots on screen (its places just outside hug it). */
  bounds?: Box | null;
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
  if (candidate.kind === LabelKind.Area) {
    if (current > 0) out.push(current);
    for (let slot = 0; slot < areaSlots; slot += 1) if (slot !== current) out.push(slot);
    return out;
  }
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
    if (facing < -0.25 && !candidate.anyway) continue;
    scored.push([slot, facing + (slot === current ? 0.35 : 0) - (slot >= noteSlots ? 0.05 : 0)]);
  }
  scored.sort((p, q) => q[1] - p[1] || p[0] - q[0]);
  for (const [slot] of scored) out.push(slot);
  return out;
}

/**
 * A ramo's name tries, in order: its middle; inside its body (two rings of eight places); just
 * outside it with a short gap (two rings); then farther out, turning (`areaSlots` in all). The
 * directions: up, down, left, right, then the diagonals.
 */
export const areaInside = 17;
export const areaNear = 33;
export const areaSlots = 97;
const areaDirections: readonly (readonly [number, number])[] = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [-Math.SQRT1_2, -Math.SQRT1_2],
  [Math.SQRT1_2, Math.SQRT1_2],
  [-Math.SQRT1_2, Math.SQRT1_2]
];

function areaBox(candidate: LabelCandidate, slot: number, out: Box, width: number, height: number) {
  const { x, y } = candidate;
  const r = Math.max(candidate.r, 1);
  const { areaRim, areaGap } = config.labels;
  let cx = x;
  let cy = y;
  if (slot > 0 && slot < areaInside) {
    const [dx, dy] = areaDirections[(slot - 1) % 8]!;
    const share = slot <= 8 ? 0.45 : 0.85;
    cx = x + dx * r * share;
    cy = y + dy * r * share;
  } else if (slot >= areaInside && slot < areaNear && candidate.bounds) {
    // Just outside the box of its dots: the name's near edge a short gap beyond it, on that side
    // (a second row one line further out).
    const b = candidate.bounds;
    const [dx, dy] = areaDirections[(slot - areaInside) % 8]!;
    const row = slot >= areaInside + 8 ? height + areaGap : 0;
    cx =
      dx > 0.1
        ? b.x1 + areaGap + width / 2 + row
        : dx < -0.1
          ? b.x0 - areaGap - width / 2 - row
          : x;
    cy =
      dy > 0.1
        ? b.y1 + areaGap + height / 2 + row
        : dy < -0.1
          ? b.y0 - areaGap - height / 2 - row
          : y;
    // Beside it, the name stays level with its middle; on a diagonal, it tucks in by a third.
    if (dx !== 0 && dy !== 0) {
      cx -= dx * Math.SQRT2 * (width / 3);
      cy -= dy * Math.SQRT2 * (height / 3);
    }
  } else if (slot >= areaInside && slot < areaNear) {
    // Just outside: the box's near edge a short gap beyond the body's rim.
    const [dx, dy] = areaDirections[(slot - areaInside) % 8]!;
    const extent = Math.abs(dx) * (width / 2) + Math.abs(dy) * (height / 2);
    const away = r * areaRim + areaGap + extent + (slot >= areaInside + 8 ? height + areaGap : 0);
    cx = x + dx * away;
    cy = y + dy * away;
  } else if (slot >= areaNear) {
    // Farther, turning outward: some room is always found inside the frame.
    const k = slot - areaNear;
    const angle = k * 2.399963;
    const away = r * areaRim + areaGap + height + (k + 1) * height * 0.9;
    cx = x + Math.cos(angle) * away;
    cy = y + Math.sin(angle) * away;
  }
  out.x0 = cx - width / 2;
  out.y0 = cy - height / 2;
}

const inView = (candidate: LabelCandidate, viewport: { width: number; height: number }) =>
  candidate.x >= 0 &&
  candidate.y >= 0 &&
  candidate.x <= viewport.width &&
  candidate.y <= viewport.height;

export function slotBox(
  candidate: LabelCandidate,
  slot: number,
  out: Box,
  /** A ramo's name is moved inside the view (its places near the frame's edge stay usable). */
  viewport?: { width: number; height: number }
): Box {
  const { x, y, r } = candidate;
  const width = candidate.width * candidate.scale;
  const height = candidate.height * candidate.scale;
  const gap = config.labels.gap;
  const diagonal = (r + gap) * Math.SQRT1_2 + 1;
  if (candidate.kind === LabelKind.Area) {
    areaBox(candidate, slot, out, width, height);
    // Only a ramo whose middle is in view looks for its name's place (moved inside the frame); one
    // off the view keeps its middle, and leaves the frame with it.
    if (viewport && inView(candidate, viewport)) {
      out.x0 = Math.min(Math.max(out.x0, 0), Math.max(0, viewport.width - width));
      out.y0 = Math.min(Math.max(out.y0, 0), Math.max(0, viewport.height - height));
    }
  } else if (candidate.kind !== LabelKind.Note || r <= 0) {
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
  /** Per candidate: 1 a ramo's name over dots (no clean place was near): it wears its plate. */
  plate?: Uint8Array;
}

/**
 * The dots under a ramo's name's box: how many of its own ramo's, and how many of another's (or
 * of a note without a place); `theirs` when the place lies nearer another ramo's body than its own
 * (a name there would read as that ramo's).
 */
export interface DotCount {
  own: number;
  foreign: number;
  theirs: boolean;
}
export type DotTest = (box: Box, area: number) => DotCount;

/**
 * What a place costs a ramo's name on the plane (lower is better): dots under it (another ramo's
 * far more than its own), its distance from the ramo's middle (its slot's ring), and, outside the
 * body, a place on the side facing the picture's middle (the name belongs on its ramo's own side).
 */
export function areaPlaceCost(slot: number, dots: DotCount, outward: number): number {
  if (dots.theirs) return Infinity;
  const ring =
    slot === 0
      ? 0
      : slot < 9
        ? 1
        : slot < areaInside
          ? 2
          : slot < areaInside + 8
            ? 3
            : slot < areaNear
              ? 6
              : 22 + (slot - areaNear);
  const facing = slot >= areaInside ? Math.max(0, -outward) * 4 : 0;
  // Its own dots count up to a few (a name over its own body, on its plate, beats one far out).
  return dots.foreign * 40 + Math.min(dots.own, 3) * 5 + ring + facing;
}

/** Each area slot's direction from the ramo's middle (0, 0 for its middle). */
export function areaSlotDirection(slot: number): readonly [number, number] {
  if (slot <= 0) return [0, 0];
  if (slot < areaNear) return areaDirections[(slot - (slot < areaInside ? 1 : areaInside)) % 8]!;
  const angle = (slot - areaNear) * 2.399963;
  return [Math.cos(angle), Math.sin(angle)];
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
    // The ramos' names first, whatever else: nothing may take their room.
    const areaFirst = Number(b.kind === LabelKind.Area) - Number(a.kind === LabelKind.Area);
    return areaFirst || b.forced - a.forced || rank(b) - rank(a) || a.key - b.key;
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
  softGrid: BoxGrid = new BoxGrid(),
  /** The dots under a ramo's name (absent: none counted). */
  dots?: DotTest,
  /** Each ramo name's ramo, by the candidate's key. */
  areaOf?: (key: number) => number,
  /** A ramo's outward direction on screen (from the picture's middle to its own, unit), or none. */
  outwardOf?: (area: number) => readonly [number, number]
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
  if (!out.plate || out.plate.length < out.slot.length) out.plate = new Uint8Array(out.slot.length);
  out.slot.fill(-1, 0, count);
  out.state.fill(LabelState.Absent, 0, count);
  out.plate.fill(0, 0, count);
  const plate = out.plate;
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
    const slots =
      candidate.kind === LabelKind.Area
        ? areaSlots
        : candidate.kind === LabelKind.Note && candidate.r > 0
          ? directedSlots
          : 1;
    const current =
      candidate.shown && candidate.slot >= 0 && candidate.slot < slots ? candidate.slot : -1;
    if (wanted && candidate.kind === LabelKind.Area) {
      slotOrder(candidate, current, tried);
      const area = areaOf ? areaOf(candidate.key) : -1;
      const searched = inView(candidate, viewport);
      if (dots) {
        // The plane: the cheapest free place (`areaPlaceCost`), the current one kept unless
        // another is clearly better; over dots (no clean place) it wears its plate.
        const [ox, oy] = outwardOf?.(area) ?? [0, 0];
        let best = -1;
        let bestCost = Infinity;
        let bestDotted = false;
        for (const slot of tried) {
          if (slot > 0 && !searched) continue;
          slotBox(candidate, slot, scratch, viewport);
          if (!free(scratch)) continue;
          const under = dots(scratch, area);
          const [dx, dy] = areaSlotDirection(slot);
          const cost =
            areaPlaceCost(slot, under, dx * ox + dy * oy) -
            (slot === current ? config.labels.areaStay : 0);
          if (cost < bestCost)
            [best, bestCost, bestDotted] = [slot, cost, under.own + under.foreign > 0];
        }
        if (best >= 0) {
          slotBox(candidate, best, scratch, viewport);
          grid.add(scratch);
          out.slot[index] = best;
          out.state[index] = LabelState.Placed;
          plate[index] = bestDotted ? 1 : 0;
        }
      } else {
        // The globe: its ball is dots all through, and a name out beyond its ramo would read as no
        // ramo's: only its middle and the places just round it.
        for (const slot of tried) {
          if (slot >= areaInside || (slot > 0 && !searched)) continue;
          slotBox(candidate, slot, scratch, viewport);
          if (!free(scratch)) continue;
          grid.add(scratch);
          out.slot[index] = slot;
          out.state[index] = LabelState.Placed;
          break;
        }
      }
      if (out.state[index] === LabelState.Placed || !candidate.shown) continue;
    } else if (wanted) {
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
    if (current >= 0 && free(slotBox(candidate, current, scratch, viewport))) {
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
