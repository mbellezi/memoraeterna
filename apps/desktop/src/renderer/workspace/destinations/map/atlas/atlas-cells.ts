// The Atlas's flat map (F7; the F6 preview's drawing, design record §5.4): every note is one
// hexagonal cell. The cells are laid on the same geography as the relief: each note takes the free
// cell nearest to its own place on the map, topic by topic, so an area sits where it sits in
// "Relevo" and the notes of a topic stay together. Pure and deterministic: the same read gives the
// same cells.
import type { TopicsAtlas, TopicsAtlasTopic } from "../../../../../shared/ipc-topics-atlas";
import type { AtlasIndex } from "./atlas-model";

export interface AtlasCell {
  /** Axial coordinates on a pointy-top hexagonal lattice. */
  q: number;
  r: number;
  /** The cell's centre, in map units. */
  x: number;
  y: number;
  noteId: string;
  topicId: string;
  areaId: string;
  isNew: boolean;
}

/** A border between two cells, or between a cell and the sea: a segment in map units. */
export type CellEdge = readonly [number, number, number, number];

export interface AtlasCells {
  /** The hexagon's circumradius (centre to corner), in map units. */
  size: number;
  cells: readonly AtlasCell[];
  byNote: ReadonlyMap<string, AtlasCell>;
  /** The six corners of a cell around its centre, as offsets in map units. */
  corners: readonly (readonly [number, number])[];
  /** Borders by what they separate: the coast, two areas, two topics of one area. */
  coast: readonly CellEdge[];
  areaBorders: readonly CellEdge[];
  topicBorders: readonly CellEdge[];
  /** Where a topic's name goes: the centre of the cell nearest to the middle of its cells. */
  anchors: ReadonlyMap<string, { x: number; y: number; cells: number }>;
  /** The frame of the cells: [minX, minY, maxX, maxY] in map units. */
  bounds: readonly [number, number, number, number];
  /** The cell at a map point; null in the sea. */
  cellAt(x: number, y: number): AtlasCell | null;
  /** The closed outline of a topic's cells (its own and its subtopics'), as segments. */
  outlineOf(topicId: string): CellEdge[];
}

const SQRT3 = Math.sqrt(3);
/** The six neighbours of an axial cell, in the order of the edges between the corners below. */
const neighbours: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1]
];
/** The cells take the land's whole area: one cell's worth of land per note. */
const fill = 1;

const key = (q: number, r: number) => `${q},${r}`;

/** The axial cell that holds a point (cube rounding). */
function round(fq: number, fr: number): [number, number] {
  const fs = -fq - fr;
  let q = Math.round(fq);
  let r = Math.round(fr);
  const s = Math.round(fs);
  const dq = Math.abs(q - fq);
  const dr = Math.abs(r - fr);
  const ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return [q, r];
}

export function buildCells(atlas: TopicsAtlas, index: AtlasIndex): AtlasCells {
  const [minX, minY, side] = atlas.frame;
  const cx = minX + side / 2;
  const cy = minY + side / 2;
  // The land's area from its outline (shoelace), shared among the notes.
  let area = 0;
  for (let i = 0, j = atlas.outline.length - 2; i < atlas.outline.length; j = i, i += 2)
    area += atlas.outline[j]! * atlas.outline[i + 1]! - atlas.outline[i]! * atlas.outline[j + 1]!;
  area = Math.abs(area) / 2 || side * side;
  const size = Math.sqrt((2 * fill * area) / (3 * SQRT3 * Math.max(1, atlas.notes.length)));
  const toAxial = (x: number, y: number): [number, number] =>
    round(((SQRT3 / 3) * (x - cx) - (y - cy) / 3) / size, ((2 / 3) * (y - cy)) / size);
  const centre = (q: number, r: number): [number, number] => [
    cx + size * SQRT3 * (q + r / 2),
    cy + size * 1.5 * r
  ];

  // Topic by topic (parents first, as the read lists them), a topic's notes from its middle out.
  const taken = new Map<string, AtlasCell>();
  const cells: AtlasCell[] = [];
  const notesOf = new Map<string, typeof atlas.notes>();
  for (const note of atlas.notes) {
    const list = notesOf.get(note.topicId);
    if (list) list.push(note);
    else notesOf.set(note.topicId, [note]);
  }
  for (const topic of atlas.topics) {
    const own = notesOf.get(topic.id);
    if (!own) continue;
    const mx = own.reduce((sum, note) => sum + note.x, 0) / own.length;
    const my = own.reduce((sum, note) => sum + note.y, 0) / own.length;
    const ordered = [...own].sort(
      (a, b) =>
        Math.hypot(a.x - mx, a.y - my) - Math.hypot(b.x - mx, b.y - my) || (a.id < b.id ? -1 : 1)
    );
    for (const note of ordered) {
      const [q0, r0] = toAxial(note.x, note.y);
      let found: [number, number] | null = taken.has(key(q0, r0)) ? null : [q0, r0];
      // Rings of growing radius around the note's own cell; in a ring, the cell nearest the note.
      for (let ring = 1; found === null; ring += 1) {
        let best = Infinity;
        let q = q0 + neighbours[4]![0] * ring;
        let r = r0 + neighbours[4]![1] * ring;
        for (let side6 = 0; side6 < 6; side6 += 1) {
          for (let step = 0; step < ring; step += 1) {
            if (!taken.has(key(q, r))) {
              const [x, y] = centre(q, r);
              const distance = Math.hypot(x - note.x, y - note.y);
              if (distance < best) {
                best = distance;
                found = [q, r];
              }
            }
            q += neighbours[side6]![0];
            r += neighbours[side6]![1];
          }
        }
      }
      const [x, y] = centre(found[0], found[1]);
      const cell: AtlasCell = {
        q: found[0],
        r: found[1],
        x,
        y,
        noteId: note.id,
        topicId: note.topicId,
        areaId: topic.areaId,
        isNew: note.isNew
      };
      taken.set(key(cell.q, cell.r), cell);
      cells.push(cell);
    }
  }

  // Corner k is at 30° + 60°·k; edge k (between corners k and k + 1... wrapped) faces neighbour k.
  const corners = Array.from({ length: 6 }, (_, k): [number, number] => {
    const angle = (Math.PI / 180) * (60 * k - 30);
    return [size * Math.cos(angle), size * Math.sin(angle)];
  });
  const edge = (cell: AtlasCell, k: number): CellEdge => {
    const a = corners[k]!;
    const b = corners[(k + 1) % 6]!;
    return [cell.x + a[0], cell.y + a[1], cell.x + b[0], cell.y + b[1]];
  };
  // The depth-2 topic a cell belongs to (its own topic for an area's direct note).
  const second = new Map<string, string>();
  const secondOf = (topicId: string): string => {
    let found = second.get(topicId);
    if (found === undefined) {
      let at: TopicsAtlasTopic | undefined = index.byId.get(topicId);
      while (at && at.depth > 2 && at.parentId) at = index.byId.get(at.parentId);
      found = at?.id ?? topicId;
      second.set(topicId, found);
    }
    return found;
  };
  // The sea is every empty cell that can be reached from outside the map. An empty cell the land
  // closes in is a gap in it, not a shore: no coast is drawn around it.
  let q0 = Infinity;
  let q1 = -Infinity;
  let r0 = Infinity;
  let r1 = -Infinity;
  for (const cell of cells) {
    q0 = Math.min(q0, cell.q - 1);
    q1 = Math.max(q1, cell.q + 1);
    r0 = Math.min(r0, cell.r - 1);
    r1 = Math.max(r1, cell.r + 1);
  }
  const sea = new Set<string>();
  const queue: [number, number][] = cells.length > 0 ? [[q0, r0]] : [];
  if (queue.length > 0) sea.add(key(q0, r0));
  for (let at = 0; at < queue.length; at += 1) {
    const [q, r] = queue[at]!;
    for (const [dq, dr] of neighbours) {
      const nq = q + dq;
      const nr = r + dr;
      if (nq < q0 || nq > q1 || nr < r0 || nr > r1) continue;
      const k = key(nq, nr);
      if (sea.has(k) || taken.has(k)) continue;
      sea.add(k);
      queue.push([nq, nr]);
    }
  }
  // Gaps the land closed in are filled from its own shore: the gap takes, from the topic that
  // surrounds it most, the shore cell that juts farthest from that topic's middle. The cell it
  // leaves is sea, so no new gap opens, and every cell is still exactly one note.
  const byTopic = new Map<string, AtlasCell[]>();
  for (const cell of cells) {
    const list = byTopic.get(cell.topicId);
    if (list) list.push(cell);
    else byTopic.set(cell.topicId, [cell]);
  }
  const touchesSea = (cell: AtlasCell) =>
    neighbours.some(([dq, dr]) => sea.has(key(cell.q + dq, cell.r + dr)));
  const gaps: [number, number][] = [];
  for (let r = r0; r <= r1; r += 1)
    for (let q = q0; q <= q1; q += 1)
      if (!taken.has(key(q, r)) && !sea.has(key(q, r))) gaps.push([q, r]);
  for (const [q, r] of gaps) {
    const around = new Map<string, number>();
    for (const [dq, dr] of neighbours) {
      const beside = taken.get(key(q + dq, r + dr));
      if (beside) around.set(beside.topicId, (around.get(beside.topicId) ?? 0) + 1);
    }
    const ranked = [...around].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    for (const [topicId] of ranked) {
      const own = byTopic.get(topicId) ?? [];
      const mx = own.reduce((sum, cell) => sum + cell.x, 0) / own.length;
      const my = own.reduce((sum, cell) => sum + cell.y, 0) / own.length;
      let mover: AtlasCell | null = null;
      let reach = -1;
      for (const cell of own) {
        if (!touchesSea(cell)) continue;
        const distance = Math.hypot(cell.x - mx, cell.y - my);
        if (distance > reach || (distance === reach && mover && cell.noteId < mover.noteId)) {
          mover = cell;
          reach = distance;
        }
      }
      if (!mover) continue;
      taken.delete(key(mover.q, mover.r));
      sea.add(key(mover.q, mover.r));
      [mover.x, mover.y] = centre(q, r);
      mover.q = q;
      mover.r = r;
      taken.set(key(q, r), mover);
      break;
    }
    if (taken.has(key(q, r))) continue;
    // A gap among topics that have no shore: the row of cells between it and the nearest sea
    // moves one place inward, each note by one cell, and the row's far end becomes sea.
    let run: AtlasCell[] | null = null;
    for (const [dq, dr] of neighbours) {
      const row: AtlasCell[] = [];
      for (let step = 1; ; step += 1) {
        const at = key(q + dq * step, r + dr * step);
        const cell = taken.get(at);
        if (cell) row.push(cell);
        else {
          if (sea.has(at) && (run === null || row.length < run.length)) run = row;
          break;
        }
      }
    }
    if (!run) continue;
    let [toQ, toR] = [q, r];
    for (const cell of run) {
      const [fromQ, fromR] = [cell.q, cell.r];
      taken.delete(key(fromQ, fromR));
      [cell.x, cell.y] = centre(toQ, toR);
      cell.q = toQ;
      cell.r = toR;
      taken.set(key(toQ, toR), cell);
      [toQ, toR] = [fromQ, fromR];
    }
    sea.add(key(toQ, toR));
  }
  const coast: CellEdge[] = [];
  const areaBorders: CellEdge[] = [];
  const topicBorders: CellEdge[] = [];
  let bx0 = Infinity;
  let by0 = Infinity;
  let bx1 = -Infinity;
  let by1 = -Infinity;
  for (const cell of cells) {
    bx0 = Math.min(bx0, cell.x - size);
    bx1 = Math.max(bx1, cell.x + size);
    by0 = Math.min(by0, cell.y - size);
    by1 = Math.max(by1, cell.y + size);
    for (let k = 0; k < 6; k += 1) {
      const beside = key(cell.q + neighbours[k]![0], cell.r + neighbours[k]![1]);
      const other = taken.get(beside);
      if (!other) {
        if (sea.has(beside)) coast.push(edge(cell, k));
      }
      // A border between two cells is listed once, from the first three sides.
      else if (k < 3) {
        if (other.areaId !== cell.areaId) areaBorders.push(edge(cell, k));
        else if (secondOf(other.topicId) !== secondOf(cell.topicId))
          topicBorders.push(edge(cell, k));
      }
    }
  }

  // A topic's cells are its own notes' and its subtopics': every ancestor counts a cell.
  const groups = new Map<string, AtlasCell[]>();
  for (const cell of cells) {
    for (
      let at = index.byId.get(cell.topicId);
      at;
      at = at.parentId ? index.byId.get(at.parentId) : undefined
    ) {
      const list = groups.get(at.id);
      if (list) list.push(cell);
      else groups.set(at.id, [cell]);
    }
  }
  const anchors = new Map<string, { x: number; y: number; cells: number }>();
  for (const [topicId, list] of groups) {
    const mx = list.reduce((sum, cell) => sum + cell.x, 0) / list.length;
    const my = list.reduce((sum, cell) => sum + cell.y, 0) / list.length;
    let best = list[0]!;
    for (const cell of list)
      if (Math.hypot(cell.x - mx, cell.y - my) < Math.hypot(best.x - mx, best.y - my)) best = cell;
    anchors.set(topicId, { x: best.x, y: best.y, cells: list.length });
  }

  return {
    size,
    cells,
    byNote: new Map(cells.map((cell) => [cell.noteId, cell])),
    corners,
    coast,
    areaBorders,
    topicBorders,
    anchors,
    bounds: cells.length > 0 ? [bx0, by0, bx1, by1] : [minX, minY, minX + side, minY + side],
    cellAt(x, y) {
      const [q, r] = toAxial(x, y);
      return taken.get(key(q, r)) ?? null;
    },
    outlineOf(topicId) {
      const inside = new Set((groups.get(topicId) ?? []).map((cell) => key(cell.q, cell.r)));
      const out: CellEdge[] = [];
      for (const cell of groups.get(topicId) ?? [])
        for (let k = 0; k < 6; k += 1)
          if (!inside.has(key(cell.q + neighbours[k]![0], cell.r + neighbours[k]![1])))
            out.push(edge(cell, k));
      return out;
    }
  };
}

/** The four steps of the scale (design record §5.4): what the map names at each. */
export const atlasLevels = [1, 2, 3, 4] as const;
export type AtlasLevel = (typeof atlasLevels)[number];

/** A cell this wide on screen (px, flat side to flat side) can carry its note's title beside it. */
export const noteLevelPitch = 26;

/**
 * The scale step of a view, from how wide a cell is drawn (`pitch`, px) against how wide it is when
 * the whole map fits (`fitPitch`): the steps are spread evenly, by ratio, between the fitted view
 * and the one that names the notes. A small library whose cells are already wide when it fits is
 * at step 4 at once.
 */
export function levelOf(pitch: number, fitPitch: number): AtlasLevel {
  if (pitch >= noteLevelPitch) return 4;
  if (fitPitch >= noteLevelPitch) return 4;
  const t = Math.log(pitch / fitPitch) / Math.log(noteLevelPitch / fitPitch);
  return t < 1 / 3 ? 1 : t < 2 / 3 ? 2 : 3;
}

/** The cell width (px) a step is shown at: the inverse of `levelOf`, at the start of the step. */
export function pitchOf(level: AtlasLevel, fitPitch: number): number {
  if (fitPitch >= noteLevelPitch) return fitPitch;
  return fitPitch * (noteLevelPitch / fitPitch) ** ((level - 1) / 3);
}
