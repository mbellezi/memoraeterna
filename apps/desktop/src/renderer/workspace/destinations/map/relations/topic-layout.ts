/**
 * The Grafo's topic picture as geometry (F6 T214 round 2, A2 and B1): one disc for each topic with
 * its AREA by its note count, placed so that the topics that are linked stand near each other and no
 * two discs touch. The layout is in unit space and is the same for the same topics and links at any
 * frame size (the seed is the data, never the frame); `fitTopicDiscs` then fits it to a frame. The
 * notes view puts each topic's notes inside the same discs (`gatherNotes`), so the two views are one
 * map seen at two scales and a zoom between them does not shuffle the picture.
 *
 * Pure functions: no DOM, no timer, no random choice (ties break by id).
 */

import { branchConfig } from "./branch-config";

export interface TopicInput {
  id: string;
  /** Notes drawn in the topic: the disc's area. */
  notes: number;
}

export interface TopicLink {
  a: string;
  b: string;
  /** Connections between the two topics. */
  weight: number;
}

export interface TopicDisc {
  id: string;
  x: number;
  y: number;
  r: number;
}

/** The biggest disc's radius in unit space, and the least (for a topic of one note beside a big one). */
export const unitDisc = { max: 0.28, min: 0.08, gap: 0.2 } as const;

const goldenAngle = 2.399963229728653;

function byId<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function layoutTopics(
  topics: readonly TopicInput[],
  links: readonly TopicLink[]
): TopicDisc[] {
  const ordered = [...topics].sort((a, b) => b.notes - a.notes || byId(a, b));
  if (ordered.length === 0) return [];
  const most = Math.max(1, ...ordered.map((topic) => topic.notes));
  const discs = ordered.map((topic, index) => {
    const r = Math.max(unitDisc.min, unitDisc.max * Math.sqrt(Math.max(0, topic.notes) / most));
    const angle = index * goldenAngle;
    const ring = 0.5 * Math.sqrt(index / Math.max(1, ordered.length - 1)) + (index === 0 ? 0 : 0.2);
    return { id: topic.id, x: Math.cos(angle) * ring, y: Math.sin(angle) * ring, r };
  });
  const at = new Map(discs.map((disc) => [disc.id, disc]));
  const weights = new Map<string, number>();
  for (const link of links) {
    if (link.a === link.b || !at.has(link.a) || !at.has(link.b) || !(link.weight > 0)) continue;
    const key = link.a < link.b ? `${link.a}\u0000${link.b}` : `${link.b}\u0000${link.a}`;
    weights.set(key, (weights.get(key) ?? 0) + link.weight);
  }
  const heaviest = Math.max(1, ...weights.values());
  // Every pair in a fixed order (by id), so the same data is the same drawing in any input order.
  const pairs: { a: TopicDisc; b: TopicDisc; weight: number }[] = [];
  const byName = [...discs].sort(byId);
  for (let i = 0; i < byName.length; i += 1)
    for (let j = i + 1; j < byName.length; j += 1)
      pairs.push({
        a: byName[i]!,
        b: byName[j]!,
        weight: weights.get(`${byName[i]!.id}\u0000${byName[j]!.id}`) ?? 0
      });
  for (let round = 0; round < 400; round += 1) {
    // Linked topics draw near (the heavier the link, the nearer); unlinked ones keep a little apart.
    for (const pair of pairs) {
      const dx = pair.b.x - pair.a.x;
      const dy = pair.b.y - pair.a.y;
      const length = Math.hypot(dx, dy) || 1e-6;
      const touch = pair.a.r + pair.b.r + unitDisc.gap;
      const linked = pair.weight > 0;
      const near = touch + (linked ? 0.3 * (1 - pair.weight / heaviest) : 0.35);
      const strength = linked ? 0.03 * (0.4 + (0.6 * pair.weight) / heaviest) : 0.006;
      const pull = ((length - near) * strength) / length;
      pair.a.x += dx * pull;
      pair.a.y += dy * pull;
      pair.b.x -= dx * pull;
      pair.b.y -= dy * pull;
    }
    for (let i = 0; i < discs.length; i += 1)
      for (let j = i + 1; j < discs.length; j += 1) {
        const a = discs[i]!;
        const b = discs[j]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        const need = a.r + b.r + unitDisc.gap;
        if (length >= need) continue;
        const angle = length === 0 ? i + j * goldenAngle : Math.atan2(dy, dx);
        const push = (need - length) / 2 + 1e-6;
        a.x -= Math.cos(angle) * push;
        a.y -= Math.sin(angle) * push;
        b.x += Math.cos(angle) * push;
        b.y += Math.sin(angle) * push;
      }
    // A weak pull to the middle keeps unlinked topics from drifting off.
    for (const disc of discs) {
      disc.x *= 0.995;
      disc.y *= 0.995;
    }
  }
  return orient(discs);
}

/** Centres the discs (by area) and lays their long axis along x; the same sign for the same data. */
function orient(discs: TopicDisc[]): TopicDisc[] {
  const area = discs.reduce((sum, disc) => sum + disc.r * disc.r, 0) || 1;
  const cx = discs.reduce((sum, disc) => sum + disc.x * disc.r * disc.r, 0) / area;
  const cy = discs.reduce((sum, disc) => sum + disc.y * disc.r * disc.r, 0) / area;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const disc of discs) {
    const dx = disc.x - cx;
    const dy = disc.y - cy;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  const angle = -0.5 * Math.atan2(2 * xy, xx - yy);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const turned = discs.map((disc) => ({
    id: disc.id,
    r: disc.r,
    x: (disc.x - cx) * cos - (disc.y - cy) * sin,
    y: (disc.x - cx) * sin + (disc.y - cy) * cos
  }));
  // The biggest topic stands on the left: the same sign whatever the principal axis said.
  if (turned.length > 1 && turned[0]!.x > 0)
    for (const disc of turned) {
      disc.x = -disc.x;
      disc.y = -disc.y;
    }
  return turned;
}

export interface TopicFitOptions {
  /** The biggest disc's radius as a share of the frame's shorter side. */
  maxShare: number;
  /** The least radius, in px. */
  minPx: number;
  /** Padding around the drawing, in px. */
  pad: number;
}

export interface FittedTopicDisc extends TopicDisc {
  /** Pixels per unit of the layout the positions were scaled by. */
  scale: number;
}

/**
 * The discs in a frame of `width` x `height` px: the radii by area (the biggest `maxShare` of the
 * shorter side, shrunk only when the frame is too small for the layout), the positions spread by
 * the one scale that makes the drawing's bounding box as large as the frame allows, so it takes the
 * limiting dimension whole (less the padding) at any frame size.
 */
export function fitTopicDiscs(
  discs: readonly TopicDisc[],
  size: { width: number; height: number },
  options: TopicFitOptions
): FittedTopicDisc[] {
  if (discs.length === 0) return [];
  const availX = Math.max(1, size.width - options.pad * 2);
  const availY = Math.max(1, size.height - options.pad * 2);
  const biggest = Math.max(...discs.map((disc) => disc.r));
  const maxPx = Math.max(options.minPx, options.maxShare * Math.min(size.width, size.height));
  if (discs.length === 1)
    return [
      {
        ...discs[0]!,
        x: size.width / 2,
        y: size.height / 2,
        r: Math.min(maxPx, availX / 2, availY / 2),
        scale: 1
      }
    ];
  let rho = 1;
  let scale = 1;
  let radii: number[] = [];
  for (let step = 0; step < 8; step += 1) {
    radii = discs.map((disc) => Math.max(options.minPx, (rho * maxPx * disc.r) / biggest));
    const extent = (k: number) => {
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      discs.forEach((disc, index) => {
        x0 = Math.min(x0, k * disc.x - radii[index]!);
        x1 = Math.max(x1, k * disc.x + radii[index]!);
        y0 = Math.min(y0, k * disc.y - radii[index]!);
        y1 = Math.max(y1, k * disc.y + radii[index]!);
      });
      return { x0, x1, y0, y1 };
    };
    let low = 0;
    let high = 1e5;
    for (let i = 0; i < 50; i += 1) {
      const mid = (low + high) / 2;
      const box = extent(mid);
      if (box.x1 - box.x0 <= availX && box.y1 - box.y0 <= availY) low = mid;
      else high = mid;
    }
    scale = low;
    // The units of the layout never overlap at `maxPx / biggest` px each: a smaller scale needs smaller discs.
    const clear = maxPx / biggest;
    if (scale >= clear * 0.999) break;
    rho = Math.max(0.25, (rho * scale) / clear);
  }
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  discs.forEach((disc, index) => {
    x0 = Math.min(x0, scale * disc.x - radii[index]!);
    x1 = Math.max(x1, scale * disc.x + radii[index]!);
    y0 = Math.min(y0, scale * disc.y - radii[index]!);
    y1 = Math.max(y1, scale * disc.y + radii[index]!);
  });
  const shiftX = size.width / 2 - (x0 + x1) / 2;
  const shiftY = size.height / 2 - (y0 + y1) / 2;
  return discs.map((disc, index) => ({
    id: disc.id,
    r: radii[index]!,
    x: scale * disc.x + shiftX,
    y: scale * disc.y + shiftY,
    scale
  }));
}

/**
 * The radius `n` notes need to stand `apart` from one another, loosely packed (well under the
 * hexagonal packing's density, so the deterministic passes below reach it).
 */
export function spreadRoom(n: number, apart: number): number {
  if (!(apart > 0) || n < 2) return 0;
  return apart * (branchConfig.spreadRoom.perRoot * Math.sqrt(n) + branchConfig.spreadRoom.base);
}

/**
 * Spreads one topic's notes inside its disc (T233 round 3: a dense topic overplotted into one blob):
 * any two nearer than an even share of the disc (`branchConfig.spacing` · R / √n) are pushed apart
 * along the line between them, half each, and every note is kept within `limit` of the centre; a
 * fixed number of passes in index order, and coincident notes part along an angle of their index,
 * so the same input gives the same picture (no random jitter). The physics' arrangement survives:
 * only the notes that crowd each other move.
 */
export function spreadInDisc(
  out: Float32Array,
  indices: readonly number[],
  cx: number,
  cy: number,
  limit: number,
  apart = 0
): void {
  const n = indices.length;
  if (n < 2 || !(limit > 0)) return;
  // `apart` is the least distance the screen needs (a dot's diameter and a gap, in these units): the
  // disc grows to the room that many notes need at that distance (T233 round 4, Q4 item 2).
  limit = Math.max(limit, spreadRoom(n, apart));
  const want = Math.max((branchConfig.spacing * limit) / Math.sqrt(n), apart * 1.04);
  for (let pass = 0; pass < branchConfig.spreadPasses; pass += 1) {
    let moved = false;
    for (let a = 0; a < n; a += 1) {
      const i = indices[a]!;
      for (let b = a + 1; b < n; b += 1) {
        const j = indices[b]!;
        let dx = out[j * 2]! - out[i * 2]!;
        let dy = out[j * 2 + 1]! - out[i * 2 + 1]!;
        const d = Math.hypot(dx, dy);
        if (d >= want) continue;
        if (d < 1e-9) {
          const angle = (a * n + b) * goldenAngle;
          dx = Math.cos(angle);
          dy = Math.sin(angle);
        } else {
          dx /= d;
          dy /= d;
        }
        // Half the shortfall each, damped so a crowd settles over the passes instead of bouncing.
        const push = (want - d) * 0.3;
        out[i * 2] = out[i * 2]! - dx * push;
        out[i * 2 + 1] = out[i * 2 + 1]! - dy * push;
        out[j * 2] = out[j * 2]! + dx * push;
        out[j * 2 + 1] = out[j * 2 + 1]! + dy * push;
        moved = true;
      }
    }
    for (const index of indices) {
      const ox = out[index * 2]! - cx;
      const oy = out[index * 2 + 1]! - cy;
      const length = Math.hypot(ox, oy);
      if (length > limit) {
        out[index * 2] = cx + (ox / length) * limit;
        out[index * 2 + 1] = cy + (oy / length) * limit;
      }
    }
    if (!moved) break;
  }
}

/**
 * The notes of a topic inside its disc (B1): each topic's notes keep the arrangement the physics
 * gave them, moved to the topic's centre and scaled to fill its disc; the notes with no topic stand
 * together in one small group beside the discs. `positions` are `[x0, y0, x1, y1, …]`
 * for `ids`; `unit` is the graph-space size of one unit of the layout.
 */
export function gatherNotes(input: {
  ids: readonly string[];
  groupOf: (id: string) => string | null;
  positions: ArrayLike<number>;
  discs: readonly TopicDisc[];
  unit: number;
  /** The least distance between two notes of one topic, in graph space (the screen's dot and gap over the fit's scale). */
  apart?: number;
  /** A note with no relation drawn in the scope: it joins its topic near the middle, not where the physics flung it. */
  isolated?: (id: string) => boolean;
}): Float32Array {
  const { ids, positions, discs, unit } = input;
  const apart = input.apart ?? 0;
  const out = new Float32Array(ids.length * 2);
  const disc = new Map(discs.map((entry) => [entry.id, entry]));
  const members = new Map<string, number[]>();
  const loose: number[] = [];
  ids.forEach((id, index) => {
    const group = input.groupOf(id);
    if (group === null || !disc.has(group)) loose.push(index);
    else {
      const list = members.get(group);
      if (list) list.push(index);
      else members.set(group, [index]);
    }
  });
  // A topic whose notes need more room than its disc at `apart` grows; the discs' centres then move
  // apart by the one factor that keeps every two grown discs clear of each other (Q4 item 2), so a
  // grown hull pushes its neighbours away instead of covering them.
  const grown = new Map<string, number>();
  for (const [group, indices] of members)
    grown.set(
      group,
      Math.max(disc.get(group)!.r * unit * 0.88 * 1.08, spreadRoom(indices.length, apart))
    );
  let spread = 1;
  const placed = discs.filter((entry) => grown.has(entry.id));
  for (let i = 0; i < placed.length; i += 1)
    for (let j = i + 1; j < placed.length; j += 1) {
      const a = placed[i]!;
      const b = placed[j]!;
      const between = Math.hypot(a.x - b.x, a.y - b.y) * unit;
      const need = grown.get(a.id)! + grown.get(b.id)! + unitDisc.gap * unit * 0.5;
      if (between > 0) spread = Math.max(spread, need / between);
    }
  const centre = (entry: TopicDisc) => ({ x: entry.x * unit * spread, y: entry.y * unit * spread });
  for (const [group, indices] of members) {
    const target = disc.get(group)!;
    const at = centre(target);
    // A note with no relation drawn here was flung out by the physics: it neither sets the group's
    // middle and reach nor stands apart; it joins the topic near its middle (T233 round 4, Q4 item 3).
    const linked = indices.filter((index) => !input.isolated?.(ids[index]!));
    const alone = indices.filter((index) => input.isolated?.(ids[index]!));
    const basis = linked.length > 0 ? linked : indices;
    let mx = 0;
    let my = 0;
    for (const index of basis) {
      mx += positions[index * 2]!;
      my += positions[index * 2 + 1]!;
    }
    mx /= basis.length;
    my /= basis.length;
    const reach = basis
      .map((index) => Math.hypot(positions[index * 2]! - mx, positions[index * 2 + 1]! - my))
      .sort((a, b) => a - b);
    // The 90th percentile: one far note does not shrink the rest into the middle.
    const far = reach[Math.min(reach.length - 1, Math.floor(reach.length * 0.9))] || 1;
    const room = target.r * unit * 0.88;
    const factor = Math.min(3, Math.max(0.2, room / far));
    for (const index of linked.length > 0 ? linked : []) {
      let dx = (positions[index * 2]! - mx) * factor;
      let dy = (positions[index * 2 + 1]! - my) * factor;
      const length = Math.hypot(dx, dy);
      if (length > room * 1.08) {
        dx = (dx / length) * room * 1.08;
        dy = (dy / length) * room * 1.08;
      }
      out[index * 2] = at.x + dx;
      out[index * 2 + 1] = at.y + dy;
    }
    // The lone notes on a golden spiral round the middle, in id order; the spread below parts them.
    const lone = linked.length > 0 ? alone : indices;
    lone.forEach((index, k) => {
      const angle = (k + 0.5) * goldenAngle;
      const r = room * 0.9 * Math.sqrt((k + 0.5) / lone.length);
      out[index * 2] = at.x + Math.cos(angle) * r;
      out[index * 2 + 1] = at.y + Math.sin(angle) * r;
    });
    spreadInDisc(out, indices, at.x, at.y, room * 1.08, apart);
  }
  if (loose.length > 0) {
    // Together, never scattered (T233 round 4, Q4 item 3): one small group just right of the
    // rightmost disc, on a golden spiral in id order, parted like a topic's notes.
    const right = Math.max(
      0,
      ...discs.map((entry) => centre(entry).x + (grown.get(entry.id) ?? entry.r * unit))
    );
    const room = Math.max(unitDisc.min * unit, unitDisc.max * unit * Math.sqrt(loose.length / 40));
    const cx = right + unitDisc.gap * unit + room;
    loose.forEach((index, k) => {
      const angle = (k + 0.5) * goldenAngle;
      const r = room * 0.9 * Math.sqrt((k + 0.5) / loose.length);
      out[index * 2] = cx + Math.cos(angle) * r;
      out[index * 2 + 1] = Math.sin(angle) * r;
    });
    spreadInDisc(out, loose, cx, 0, room, apart);
  }
  return out;
}
